# Readest Lite 当前进度 Handoff

## Readest Lite 0.13.0 发布与更新

- Actions 排队时，可在 Apple 芯片 Mac 上按[本地发布指南](release-local.md)运行 `node scripts/release-local.mjs --publish`，一次构建三个平台，由 Codex 补全中文说明后发布。
- 从 Actions 手动运行 Release Readest Lite。版本来自 `apps/readest-app/package.json`。修改版本后提交到 main 再触发。Android 和 Windows 必选，macOS 默认勾选。取消勾选「构建并发布 macOS ARM64 安装包」后不申请 Mac 运行器，只发布 APK、EXE 和对应签名。所有选定平台都成功后才创建 `vX.Y.Z` 正式版。若勾选后 Mac 构建失败，可对同一提交重新手动运行并取消勾选。
- 后补 Mac 包时，在 Mac 上检出该 Release 的标签，按项目说明初始化子模块、依赖和前端资源。在 `apps/readest-app` 运行 `pnpm tauri build --target aarch64-apple-darwin --bundles dmg`。将生成的 DMG 重命名为 `Readest-Lite-X.Y.Z-macos-arm64.dmg`（替换为实际版本号），用与 CI 相同的更新签名私钥执行 `pnpm tauri signer sign Readest-Lite-X.Y.Z-macos-arm64.dmg`。编辑已有 Release，先上传 `.dmg.sig` 再上传 `.dmg`，无需重新发版。Mac 客户端下次检查时即可发现该包。
- 安装包统一命名为 `Readest-Lite-X.Y.Z-android-arm64.apk`、`Readest-Lite-X.Y.Z-windows-x86_64.exe`、`Readest-Lite-X.Y.Z-macos-arm64.dmg`。每个安装包附有同名的 `.sig`。Android 沿用现有 APK 签名证书。更新文件签名与 Windows Authenticode、Apple Developer ID 和公证相互独立。
- 启动检查成功后间隔 24 小时再查，关于窗口可立即检查。客户端读取本仓库 GitHub Releases 的网页与 `expanded_assets`，只匹配高于当前版本的同平台同架构安装包。确认下载后由 Rust 使用内置公钥验签，通过后交给系统安装。旧的 `latest.json`、夜间版和应用内更新日志通道已移除，旧版首次升级需要手动安装。
- 保留仓库 Secrets 中的 `ANDROID_KEY_ALIAS`、`ANDROID_KEY_PASSWORD`、`ANDROID_KEY_BASE64`、`TAURI_SIGNING_PRIVATE_KEY` 和 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`。应用内验签公钥位于 `apps/readest-app/src-tauri/src/release_update.rs`。更换密钥前需要安排已安装版本的升级路径。

## 2026-12-29 WebDAV 409 修复与桌面版精简

本节更新了下方旧记录中的建目录和桌面打包行为。

- WebDAV 的「测试连接」只查询目录。保存可上传的连接时，从最近可访问的父目录起逐级创建缺失目录。「仅接收更改」不建目录。旧版连接保留原路径和大小写，遇到 409 可在同步时补建目录，清除失效的目录缓存并重试一次。无法确认缺失的索引读取失败时停止写入，避免覆盖远端书库。
- 界面语言保留英语、简体中文和繁体中文。其他系统语言回退到英语，书籍识别、词典及翻译目标仍保留多语言。移除废弃的翻译项和 12 个直接依赖。静态导出的 `out/locales` 共 277,085 字节。
- Windows 和 macOS 通过平台配置使用 `Readest Lite`、`com.bilingify.readest.lite`、`readest-lite`。系统默认应用数据目录与原版分开，未自动迁移旧数据。升级前可在旧版导出备份。自定义书库路径、WebDAV 路径和 `readest://` 协议保持兼容。Windows 缩略图注册、托盘和自启动设置已分开。macOS 打包不再嵌入原版 iCloud 授权和描述文件。Android 发布流程使用羽毛图标源文件。
- 本地验证通过 17,743 项单元测试（10 跳过）、223 项相关浏览器测试、217 项 Rust 主程序测试和 8 项缩略图扩展测试（1 忽略）。静态构建、lint、Rust fmt 和项目 Clippy 检查通过。内置浏览器连接本地模拟 WebDAV，验证三级中文目录、重复 MKCOL 409、配置、书库索引与 EPUB 上传。未登录真实坚果云，未打包或安装新版本。

## 2026-12-29 集成精简与 WebDAV 管理

本节优先于下方历史记录。书库右上角的「管理同步」和「设置 → 集成 → WebDAV 同步 → 管理同步」通往同一页。未连接时可预先选择书籍文件、阅读进度、批注与书签、自定义字体、完全同步和收发策略。上传书籍文件默认关闭，保存连接不会覆盖明确选择。连接启用后可立即同步。

已移除 Readwise、NeoDB、AniList、Obsidian 同步、OPDS 书源和 Audiobookshelf，以及对应后台、授权回调和远程音频代理。旧书库中的远程占位条目隐藏，保留已下载文件。保留本地 M4B、EPUB 配对音频、RSS、附近传书和 AI 服务。网页首次启动不再从 CDN 自动导入示例书。

彩色图标由内置图像生成工具基于原书本图标编辑，使用 Tauri 图标工具生成平台尺寸。应用内使用 `apps/readest-app/public/icon.png`，桌面和 Android 资源位于 `apps/readest-app/src-tauri/icons/`。保留原有墨水屏单色图标。

<details>
<summary>图标生成提示词</summary>

Edit this exact Readest app icon for its lightweight edition. Keep the square transparent canvas, the same size, silhouette and placement of the original warm cream open book, golden ruled pages, brown cover and orange ribbon. Add just one graceful, unmistakable, bold mint teal feather resting diagonally across the right page, its slim curved quill pointing toward the lower center binding, its tip extending slightly above the top right of the book within the canvas. A simple ivory shaft and 2-3 clean notches should read even at launcher-icon size. Match the original gently shaded flat illustration, no new background, no badge, no text, no border or extra objects. Keep fully transparent outside the icon.

</details>

## 2026-12-29 复查补充

以下记录优先于后面的首次交接快照。

- Android 自用版的显示名称为 `Readest Lite`，应用 ID 为 `com.bilingify.readest.lite`。Kotlin 包名保持不变，两个启动器别名跟随应用 ID。原版可同时安装，两者的数据目录独立。已移除 Android 清单中的支付权限和已删除网盘的 OAuth 回调。
- WebDAV 的手动同步和单本下载现在都传递进度、笔记开关。关闭进度同步时，书库索引也会分别保留本机和服务端进度。未开启 WebDAV 的配置迁移后保持书籍上传关闭。
- 新连接可选坚果云、Koofr、pCloud 美国区和欧洲区，也可以填写自定义 URL。同步目录默认显示 `readest`，支持修改。父目录 `rootPath` 必须已存在，最后一级 `syncFolder` 由首次写入创建。旧配置没有 `syncFolder`，仍指向原来的 `<rootPath>/Readest/`，不会重命名远端文件。
- 暂时移除 iOS 专项 Vitest 和 Linux 桌面配置测试，保留平台实现。Windows 跑全量测试建议与 CI 一样使用 Node 24，Node 22 下文档导入与 Web Locks 相关用例会失败。
- Android APK 使用本机 keystore 签名。`src-tauri/gen/android/keystore.properties` 由 Git 忽略，重新生成 Android 工程前应先保留该文件。使用 JDK 17、NDK 28.2.13676358 和 MSVC Rust 工具链构建 ARM64。
- Tauri 更新签名使用独立密钥。公钥已同步到 `tauri.conf.json` 和 `constants.ts`。稳定版 Android 下载完成后会验签，再交给系统安装。fork 的 GitHub Actions 已配置 `TAURI_SIGNING_PRIVATE_KEY`、`TAURI_SIGNING_PRIVATE_KEY_PASSWORD`、`ANDROID_KEY_ALIAS`、`ANDROID_KEY_PASSWORD`、`ANDROID_KEY_BASE64`。macOS 的 Apple 签名与公证凭据仍待配置。请勿将私钥或密码提交到 Git。

### 复查验证

- 已生成并安装 Android ARM64 release 0.12.26（12026），验证了 APK 证书、独立更新签名、系统冷启动及书库显示。内置浏览器验证了坚果云地址填充、默认目录和中文目录编辑。未连接真实网盘。
- Node 24.22.3 全量 Vitest 使用 9 个 worker、单测超时 60 秒和 Windows 长路径临时目录，19,057 通过、10 跳过。lint、Next 静态构建、Rust fmt 和 Clippy 通过。
- Windows GNU Rust 测试程序缺少 Common Controls 6 清单，给测试副本嵌入清单后 239 通过，2 个路径断言失败（`dir_scanner` 与 `range_file`）。未改动 Windows 路径校验。

## 首次交接快照

- **日期**：2026-12-29
- **仓库与分支**：`D:\ProjectSpace\github\readest-lite`，`main` 分支（个人自用 fork，禁止向上游提 PR/rebase）
- **基线 / 本轮改造提交**：基线 `5ce04073a`；本轮 15 个改造提交为 `5ce04073a..4bab53144`
- **origin 与推送**：`origin` 为 `https://github.com/gbandszxc/readest-lite`；本轮 15 个改造提交连同本 handoff 文档的独立提交一起推送到 `origin/main`。接手时以 `git log` / `git status` 为准
- **改造范围**：仅 `apps/readest-app`，不包含 e-ink 版 `apps/readest-lite`
- **工作区状态**：应用源码没有未提交改动；`packages/tauri` 子模块显示 `m`（生成文档的行尾/stat 状态差异，`git diff` 内容为空）
- **一句话目标**：将应用改造成去除 Readest 账户/支付/云服务/PostHog/Sentry、以 WebDAV 为唯一同步后端、本地高级功能解锁、仅面向 Android ARM64、Windows x64、macOS ARM64 的个人自用版本

## 已完成改造

### 1. 去账户与支付 / 云服务

- 删除 Readest 账户体系：登录/注册/设备绑定/账户与订阅页面、相关 API routes、`AuthContext`、Supabase 与账户工具、`/auth/*`、`/user/*`、`/link`、`/send`、`/s` 等页面均移除。
- 删除支付与商业化设施：Stripe、Apple/Google IAP、礼品卡、套餐/额度/用量、权益校验（premium/plan/JWT gate）、升级与购买入口均已移除；本地高级功能已解锁。
- 删除 Readest 云端服务与分享能力：Readest Cloud、云统计、分享页面/API、Send 收件箱及相关服务端代码已移除。
- 清理服务端遗留：删除 `auth-proxy`、`iap-reconcile`、`send-email` workers，以及根 `worker.ts`、`wrangler.toml`、旧云端 API routes 与相关脚本。
- 移除原云端托管 API 路由（账户、支付、分享、云统计、CrossPoint、AI/额度、TTS、翻译、Notion/Hardcover、元数据搜索、OPDS 代理等）及对应依赖。

### 2. 遥测移除

- 移除 Sentry 全链路：Rust/Tauri、Android/iOS 原生、Web 端初始化、sourcemap 上传、配置、能力声明与相关依赖。
- 移除 PostHog 与遥测同意流程：`PHContext`、`utils/telemetry`、TelemetryConsentDialog、telemetry 设置项、命令与调用点均已清理。
- 保留本地阅读统计和本地日志；不再向 Readest 上报遥测数据。

### 3. WebDAV 单通道与 UI

- 同步后端收敛为 WebDAV：保留 Readest Cloud replica、S3、Google Drive、OneDrive、Dropbox、iCloud、KOSync、BookOrbit、Grimmory、Pagebound、Hardcover、Notion 等远端同步均已删除，`settings.webdav` 是唯一同步配置。
- WebDAV 覆盖：书库索引 `library.json`、书籍文件、封面、阅读进度、书签/标注/笔记、书内配置与偏好、Book Data、自定义字体。保留原有冻结目录布局 `<rootPath>/Readest/`（`library.json`、`books/<hash>/`、`fonts.json`、`fonts/<contentId>/` 等），不要破坏已有远端目录结构。
- 同步开关与约束：`syncBooks`、`syncProgress`、`syncNotes`、`syncFonts` 及同步策略可配置；库级同步遵守 `syncProgress` / `syncNotes` 子开关。
- 设置、自定义词典等原先依赖 Readest Cloud replica 的数据降级为本地数据，不新增 WebDAV 传输通道。
- 设置入口重设计为 Settings → Integrations → WebDAV Sync：包含连接表单（URL/用户名/密码/Root Path）、状态、同步分类开关、同步策略、Sync now、浏览与清理服务端数据。书库与阅读器菜单只显示 WebDAV 状态或“配置 WebDAV”引导，不再显示登录、账户、升级入口。
- 修复 WebDAV 设置深链：书库空状态的“配置 WebDAV”等入口现在会直接切换到 Integrations → WebDAV 连接表单，并补充了回归测试。

### 4. 中文字体方案与资产位置

- 采用 `serif_plus_misans` 方案：保留衬线/书写类中文字体，并以本地 MiSans 作为默认 CJK 字体与兜底。
- 本地资产位置：
  - `apps/readest-app/public/fonts/misans/`：MiSans Regular 本地分片共 88 个 `woff2`（`0.woff2`～`87.woff2`）、`result.min.css`、`README.md`、`LICENSE`。
  - 运行时引用 `/fonts/misans/result.min.css`；构建产物验证位于 `apps/readest-app/out/fonts/misans/result.min.css` 及同目录 88 个 `woff2`。
- 保留的字体：`Huiwen-MinchoGBK`、`KingHwa_OldSong`、`Source Han Serif CN`、`GuanKiapTsingKhai-T`、`Noto Serif JP`。这些字体仍使用原有远程字体源，未改为本地打包。
- 移除的字体：`LXGW WenKai GB Screen`、`LXGW WenKai TC`、`Noto Sans SC`、`Noto Sans TC`、远程 `MiSans L3`。
- 旧设置/每书配置中指向已移除内置字体的名称会迁移到 `MiSans`；自定义字体和系统字体名称不改动。`defaultCJKFont` 默认为 `MiSans`，`MiSans` 同时进入 `FALLBACK_FONTS` 与 `CJK_SANS_SERIF_FONTS`。

### 5. 三平台打包脚本与 CI

- `apps/readest-app/package.json` 的打包脚本收敛为：
  - `build-android-arm64`：Android ARM64（`aarch64`）
  - `build-win-x64`：Windows x64（`x86_64-pc-windows-msvc`，NSIS）
  - `build-macos-arm64`：macOS ARM64（`aarch64-apple-darwin`，dmg，使用 `src-tauri/tauri.macos-nonestore.conf.json`）
- `.github/workflows/release.yml` 的 `build-tauri` 矩阵收敛为 Android arm64、macOS aarch64、Windows x86_64 三个目标；删除上游其他平台、nightly、Docker、Nix、R2/Vercel 等发布工作流。
- 清理依赖与 lockfile（记录为移除约 298 个依赖包）及旧 workers/发布脚本。
- Tauri updater 端点改为 fork releases：
  - `apps/readest-app/src-tauri/tauri.conf.json`：`https://github.com/gbandszxc/readest-lite/releases/latest/download/latest.json`
  - `apps/readest-app/src/services/constants.ts` 的 `READEST_UPDATER_FILE` / `READEST_CHANGELOG_FILE` 等也指向该 fork 地址。
- updater 公钥目前仍为上游公钥，尚未替换；详见“已知遗留与后续建议”。

### 6. 稳定性修复与测试清理

- 删除遗留 Pages Router 文件（`src/pages/_app.tsx`、`_document.tsx`）与未使用的 Rust `Window` import，修复 Next 静态构建的 `/_document` 错误。
- 恢复旧版书库恢复逻辑（legacy user id journal）；元数据所有 provider 失败时抛出 `AggregateError`；清理 annotator 死 mock 与 TTS 无用状态。
- 将测试套件与 local-first/WebDAV 行为对齐：清理已删除账户、云同步、托管服务相关 mock/测试，多批提交更新同步、字体、设置与 UI 测试。
- 修复并测试 WebDAV 设置深链，在书库菜单与空状态入口验证通过。

## 关键设计决策与保留边界

- **WebDAV 是唯一同步后端**：不再实现 Readest Cloud、S3、Google Drive、OneDrive、Dropbox、iCloud 等远端同步，也不恢复 KOSync、BookOrbit、Grimmory、Pagebound、Hardcover、Notion 等同步。
- **部分数据只保留本地**：设置、自定义词典、自定义 TTS/翻译等原先由 Readest Cloud replica 承载的数据降级为本地存储；不要恢复 replica 传输或新增 Readest 云端 API。
- **保留的第三方 OAuth / 本地集成**：AniList、NeoDB、Readwise、Obsidian、OPDS 内容源、Audiobookshelf（ABS）内容源与离线下载、LocalSend 近场传输。`src/app/auth/utils/nativeAuth.ts` 保留给 AniList/NeoDB/OPDS 等第三方 OAuth；这些不是 Readest 账户系统。
- **`web.readest.com` 边界**：主应用仅将其保留为公开链接、深链解析、`/o` 回退与 web metadata 基址（另用于 AniList OAuth origin 判断），不用于 Readest 登录、云同步或业务 API 请求。`cdn.readest.com` / `storage.readest.com` 仍用于静态资源（保留的远程字体、WordLens 词包、演示书、Android WebView 升级包），不属于账户或同步链路。
- **updater 端点与密钥边界**：端点已指向 `gbandszxc/readest-lite`，但 `src-tauri/tauri.conf.json` 的 `updater.pubkey` 与 `src/services/constants.ts` 的 `READEST_UPDATER_PUBKEY` 仍是上游公钥；发布自用更新前必须替换为自己的密钥对。
- **不要恢复的已删内容清单**（除非需求明确变更）：
  - Readest 账户、登录/注册、设备绑定、用户中心、订阅、Stripe/IAP、礼品卡、额度/用量、分享/Send 收件箱、CrossPoint。
  - Readest Cloud replica、S3、Google Drive、OneDrive、Dropbox、iCloud、KOSync、BookOrbit、Grimmory、Pagebound、Hardcover、Notion 同步，以及 ABS 进度同步（ABS 内容源/离线下载功能保留）。
  - PostHog、Sentry、遥测同意弹窗与遥测设置。
  - 已移除云端 API 路由、wrangler/workers 配置、旧无衬线中文字体（LXGW WenKai GB Screen/TC、Noto Sans SC/TC、MiSans L3）。
  - 遗留 Pages Router `_app.tsx` / `_document.tsx`。

## 验证记录

### 已通过

- `cd apps/readest-app && pnpm build`：exit 0；Next 静态构建成功，`out/fonts/misans/result.min.css` 与 88 个 `woff2` 存在。
- `cd apps/readest-app && pnpm lint`：exit 0；实际执行 `tsc --noEmit && biome lint .`，仅有 1 个 warning、1 个 info，无 error。
- `cd apps/readest-app && pnpm exec vitest run <本轮相关目标测试文件>`：54 个测试文件、978 个测试全部通过（约 36.6s）。这是目标测试集结果，不是全量结果。
- `cd apps/readest-app && cargo check -p Readest --lib`：exit 0；仅有第三方依赖构建脚本的 linker warnings（`corrupt .drectve at end of def file`），无应用编译错误。
- `cd apps/readest-app && cargo fmt -p Readest --check`：exit 0。
- Chrome + `pnpm dev-web` UI 冒烟：书库无账户/登录/升级入口；设置菜单包含 WebDAV 同步、设置、文件传输、阅读统计、生词本；字体面板显示 MiSans 及保留的衬线/书写字体；空状态“配置 WebDAV”可直达 Integrations → WebDAV 连接表单（深链修复后复测确认）。该检查为手工冒烟，除深链外没有对应端到端自动化测试。
- 打包配置静态核对：三平台脚本与 `release.yml` 矩阵核对通过；工作流 YAML 静态解析通过；执行 `pnpm install --frozen-lockfile --lockfile-only` exit 0。

### 未通过 / 未执行

- **全量 Vitest（未在最终修复后重跑）**：修复前一次全量运行（日志：`.subdriver/test-full.log`）为 1424 个测试文件 / 19321 个测试，62 个文件失败（319 个测试失败）、1356 个文件通过、6 个跳过、2 个 unhandled errors；其中约 60 个属于未改动环境的既有失败（Node 22/jsdom、`navigator.locks`、Windows 路径/CRLF、外部脚本等）。后续提交清理/对齐了大部分旧功能测试，但最终是否只剩环境型失败尚未通过全量确认。
- **`pnpm format:check`（未通过，未处理）**：因 Windows CRLF 基线产生 2970 个错误，包含未改动的 `tsconfig.json` 等文件；本轮未处理行尾/格式化基线。
- **三平台安装包与签名（未执行）**：未实际构建 Android ARM64 APK、Windows x64 NSIS、macOS ARM64 DMG，也未验证代码签名/公证。
- **Tauri updater（未验证）**：未生成真实更新包与 `.sig`，未验证从 fork 端点下载和验签；公钥仍为上游公钥。
- **Tauri 完整构建**：未运行完整 `tauri build`；只完成 Next 静态构建、Rust `cargo check` / `fmt`、脚本与 CI 矩阵静态检查。

## 已知遗留与后续建议

### 已知遗留

- **[P0] Updater 密钥未替换**：`src-tauri/tauri.conf.json` 的 `updater.pubkey` 与 `src/services/constants.ts` 的 `READEST_UPDATER_PUBKEY` 仍为上游公钥。若直接发布自用更新，签名校验会失败。
- **[P0] 三平台未实际打包/签名**：没有 Android/Windows/macOS 安装包产物，也没有 CI 实际运行验证；Android keystore、Apple Developer ID/公证、Tauri signing secrets 等未在 fork 配置验证。
- **[P1] 全量测试基线未确认**：最终只跑了 54 个目标测试文件 / 978 个测试；全量测试仍有环境型失败风险，修复后的全量结果未知。
- **[P1] format:check 基线未处理**：Windows CRLF 导致 2970 个错误；在统一行尾策略前不要直接批量格式化无关文件。
- **[P2] `packages/tauri` 子模块脏状态**：显示 `m`，但 `git -C packages/tauri diff` 无内容；疑似 Cargo 重新生成权限参考文档带来的行尾/stat 差异，提交前需确认，避免误提交子模块变动。
- **[P2] 旧浏览器扩展遗留**：`apps/readest-app/extensions/send-to-readest` 仍在 workspace 中，且代码仍含旧 `web.readest.com` 登录/上传逻辑；主应用对应的 Send API/worker 已删除，应视为失效遗留，不要当作可用功能。`download.readest.com` 仅见于测试夹具。
- **保留的远程资源**：除本地 MiSans 外，保留的中文字体、WordLens 词包、演示书和 Android WebView 升级包仍依赖 `storage.readest.com` / `cdn.readest.com`；如追求完整离线或自托管，需要另行镜像。

### 建议接手顺序

1. **配置 updater 签名并更新公钥**：生成自己的 Tauri key pair，将私钥/密码放入 fork 的 CI secrets，更新 `tauri.conf.json` 与 `constants.ts` 两处公钥。
2. **完成三平台打包与签名验证**：配置 Android keystore、Apple 证书/公证、Tauri 签名密钥，实际构建并安装验证三个目标；在 fork 上跑通 `release.yml`，检查产物、`.sig` 与 `latest.json`，再做一次真实更新验证。
3. **运行并收敛全量 Vitest**：区分并修复剩余环境型失败（Node 22/jsdom、`navigator.locks`、Windows 路径/CRLF、外部脚本），确认全量结果后再作为后续改动基线。
4. **处理格式基线**：决定仓库统一 CRLF/LF 策略（如 `.gitattributes` / 编辑器与 Biome 配置），再清理 `pnpm format:check` 的 2970 个错误。
5. **清理非核心遗留**：确认并处理 `packages/tauri` 脏状态；评估删除或改造 `extensions/send-to-readest`；按需镜像仍依赖的 `readest.com` 静态资源。

## 提交记录

以下为 `5ce04073a..4bab53144` 的 15 个提交（从旧到新）：

| 提交 | Subject |
| --- | --- |
| `dd04f0070` | `feat(fonts): bundle MiSans locally and trim CJK sans-serif fonts` |
| `b674fdb14` | `chore(telemetry): remove Sentry reporting and sourcemap upload` |
| `94165907c` | `chore(telemetry): remove PostHog and telemetry consent UI` |
| `d77941a0b` | `feat(ui): remove account surfaces and redesign WebDAV sync pages` |
| `0c2158dbe` | `refactor(sync): make WebDAV the only sync backend` |
| `ae79dee73` | `ci(release): limit packaging workflows to three target platforms` |
| `d5cb02624` | `refactor: remove account infrastructure and unlock local premium features` |
| `8682e7fb5` | `build: prune dependencies and align packaging to three targets` |
| `0800a1dcf` | `chore: ignore sub-driver workspace state` |
| `da3d783f2` | `test: reconcile test suite with local-first WebDAV build` |
| `241dd7532` | `test: finish aligning tests with local-first fork behavior` |
| `00a8c4312` | `fix: preserve legacy bookshelf recovery and polish local services` |
| `b5c127fd1` | `build: drop legacy pages router files and unused Rust import` |
| `ead9015e3` | `fix: deep-link WebDAV settings entry points to integrations panel` |
| `4bab53144` | `test: cover WebDAV settings deep-link from library menu` |

本 handoff 文档将作为独立提交随本轮提交一起推送 origin/main。

## 接手常用命令

```powershell
Set-Location D:\ProjectSpace\github\readest-lite\apps\readest-app

# TypeScript / lint（pnpm lint 内部已执行 tsc --noEmit 和 biome lint .）
pnpm exec tsc --noEmit
pnpm lint

# 定向测试示例（替换为实际测试路径）
pnpm exec vitest run src/__tests__/hooks/useProgressSync.test.tsx
# 全量测试（较慢，当前可能受既有环境失败影响）
pnpm exec vitest run

# Next 静态构建 / Web 开发预览
pnpm build
pnpm dev-web

# Rust 检查
cargo check -p Readest --lib
cargo fmt -p Readest --check

# 三平台打包（需要先准备本地环境文件与签名配置；当前尚未实际验证）
pnpm build-android-arm64
pnpm build-win-x64
pnpm build-macos-arm64
```

环境提示：

- 使用 Python 时先设置 UTF-8：PowerShell 执行 `$env:PYTHONUTF8 = "1"`；bash 使用 `PYTHONUTF8=1 <命令>`。
- Android 构建按需使用本机已安装的 JDK 17（历史路径见本地环境记录，本文不固化路径），确保 `JAVA_HOME` 指向 JDK 17；CI 使用 Zulu 17 与 NDK `28.2.13676358`。
- 新环境初始化可执行 `git submodule update --init --recursive` 与 `pnpm install --frozen-lockfile`。
