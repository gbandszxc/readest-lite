<div align="center">
  <img src="./apps/readest-app/src-tauri/icons/icon.png" alt="Readest Lite" width="112" />
  <h1>Readest Lite</h1>
  <p>基于 Readest 的本地优先、WebDAV 同步个人自用版。</p>

[![Release](https://img.shields.io/github/v/release/gbandszxc/readest-lite)](https://github.com/gbandszxc/readest-lite/releases)
[![License](https://img.shields.io/badge/license-AGPL--3.0-blue)](LICENSE)

</div>

## 项目介绍

[Readest](https://github.com/readest/readest) 是一款优秀的开源跨平台电子书阅读器。Readest Lite 是在其基础上独立维护的个人自用分支，保留原有阅读体验，将功能和依赖收敛到自己的日常使用需求。

这个项目不是从零开发的阅读器，也不以替代上游或实现与上游完整的功能对等为目标。对我而言，能够在不同设备上舒适地阅读，并通过自己的 WebDAV 服务同步阅读数据，就已经足够。

## 改造原则

- **本地优先**：阅读、书库管理、批注等核心操作不依赖 Readest 账户或云服务。
- **数据自主**：跨设备同步统一使用用户自行配置的 WebDAV，不引入新的集中式同步服务。
- **按需精简**：移除自己不需要的功能、第三方集成和发布目标，保留成熟的本地阅读能力。
- **隐私与数据安全**：移除应用内的 Sentry、PostHog 遥测；尊重同步开关，避免读取失败时覆盖远端数据，优先保障本地阅读进度。
- **独立维护**：按实际使用反馈迭代，不承诺跟随上游每次更新，不为了功能数量增加维护负担。

## 已完成的改造

截至 **0.13.3**，主要改动如下：

### 本地化与功能精简

- 移除 Readest 登录、注册、账户、订阅、支付、额度、云端分享及相关服务端设施；本地功能不再依赖账户或套餐校验。
- 移除 Readest Cloud 及其他同步后端、Sentry 和 PostHog，同时保留本地阅读统计、日志与错误恢复。
- 精简 Readwise、NeoDB、AniList、Obsidian、OPDS、Audiobookshelf 等第三方集成，移除 Docker 自托管部署配置。
- 不再依赖 Readest 托管的 AI、翻译、TTS 和元数据 API；保留仍可独立使用的本地能力及自行配置的服务（如 BYOK AI）。
- 界面保留简体中文、繁体中文和英文；书籍语言、词典与翻译目标不受此界面语言范围限制。
- 内置 MiSans 作为默认中日韩文字字体及回退字体，保留衬线和书写风格字体，并兼容被移除的内置字体设置。
- 独立的应用名称、羽毛图标、应用标识及更新渠道；目标平台的默认应用数据目录与原版分开。

### WebDAV 同步

- 统一书架、阅读器和设置中的同步入口，支持自定义 WebDAV 地址、目录选择，以及坚果云、Koofr、pCloud 等连接预设。
- 支持按需同步书籍文件、阅读进度、批注与书签、自定义字体；默认不上传书籍文件。
- 提供「仅阅读进度」「书籍和阅读进度」「自定义」三种预设，支持收发策略及完全同步；切换回自定义模式可恢复之前的分类选择。
- 仅阅读进度模式按已有书籍匹配，需要各设备预先导入相同书籍，不上传书库索引或书籍文件。
- 兼容已有 WebDAV 目录布局和路径，按需逐级创建缺失目录，修复目录创建冲突；仅接收模式不创建目录。
- 跨设备续读依据独立的翻页时间处理进度，保留本机最近五处阅读位置，支持恢复；书架提前展示最新续读章节。
- 合并并发同步请求，仅同步实际变更的阅读进度和批注；本地保存完成后即可返回书架，不必等待远端同步完成。

### 阅读体验与更新

- 沿用 Readest 的多格式阅读、排版、主题、搜索、高亮、批注、本地有声书等核心能力。
- 优化返回书架速度与首屏封面加载，修复书架下拉刷新指示器和「继续阅读」区域重叠。
- 独立发布 Android、Windows 和 macOS 安装包，从本仓库 GitHub Releases 检查更新，按平台和架构选择安装包，并在应用内验证更新签名。
- 启动时检查新版本，支持延后提醒或忽略当前版本。
- 支持 GitHub Actions 手动发布（可跳过 macOS），以及在 Apple 芯片 Mac 上本地构建、验签、草稿续传和发布。

## 下载与使用

请从本仓库的 [GitHub Releases](https://github.com/gbandszxc/readest-lite/releases) 下载对应平台的安装包，以具体版本实际提供的附件为准。

| 平台 | 架构 | 安装包 |
| --- | --- | --- |
| Android | ARM64 | APK |
| Windows | x64 | NSIS EXE |
| macOS | ARM64（Apple 芯片） | DMG |

上游官方商店、Web/PWA、iOS、Linux、Intel Mac 等不属于目前本分支的独立发布范围。

安装后可直接本地阅读。如需同步，在**设置 → 集成 → WebDAV 同步**中配置自己的服务地址、账号、目录和同步内容。建议首次连接前备份书库及阅读数据，确认同步范围与方向后再开始同步。原版与 Lite 的本地数据不会自动迁移；从原版切换时，请先导出备份，并核对现有 WebDAV 路径。

应用内更新验签不等同于 Windows Authenticode 签名或 Apple Developer ID 签名及公证。

## 自用声明

- 这是个人自用的非官方 fork，与 Readest 官方项目及其服务运营方无隶属关系。
- 公开源码与安装包仅方便共享及交流；功能取舍、更新频率和平台支持完全以个人需求为主，不承诺长期维护、固定更新周期或向后兼容。
- 本地优先并不意味着完全离线：WebDAV、更新检查、远程字体及用户主动使用的联网服务仍可能产生网络请求。
- 本分支不提供 Readest 官方云端服务，也不会为其托管服务提供镜像。若需要完整功能、更多平台或官方服务，建议使用上游 Readest。
- 使用前请自行评估风险并备份重要数据，尤其是跨版本迁移和跨设备同步。

## 开发与维护

- [本地构建与发布指南](docs/release-local.md)
- [开发交接与改造记录](docs/handoff.md)（含历史快照，以实际代码及最新提交为准）
- [提交记录](https://github.com/gbandszxc/readest-lite/commits/main)
- [上游 Readest 项目](https://github.com/readest/readest) · [上游官方文档](https://readest.com/docs)

## 许可证与致谢

Readest Lite 沿用上游的 [GNU Affero General Public License（AGPL-3.0）](LICENSE)。原始代码、阅读器设计及大部分阅读功能来自 Readest 及其贡献者；所使用的第三方库、字体和其他资源继续遵守各自的许可证和版权声明。

感谢 [Readest](https://github.com/readest/readest)、[Foliate](https://github.com/johnfactotum/foliate)、[foliate-js](https://github.com/johnfactotum/foliate-js) 及相关开源项目的开发者。

如果你喜欢这款阅读器，也欢迎支持[上游 Readest 的开发](https://donate.readest.com/)。
