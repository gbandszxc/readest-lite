# 在 Apple 芯片 Mac 上本地发布 Readest Lite

GitHub Actions 排队时可从仓库根目录运行。若同一版本的 Actions 仍在等待或构建，先取消该次运行，避免两个流程同时发版。

## 日常操作

1. 在 `apps/readest-app/package.json` 设置高于上次正式版的 `x.y.z` 版本号，将要发布的改动提交并推送到 `main`。
2. 在本地检出该提交。脚本从 `HEAD` 创建临时副本，未提交的修改和本地开发配置不会进入安装包。
3. 运行以下命令。第二条命令会公开发布。

```sh
node scripts/release-local.mjs --check
node scripts/release-local.mjs --publish
```

如果想先检查安装包，可以分两步执行。已初始化依赖的工作区也可以把 `node scripts/release-local.mjs` 换成 `pnpm release:local`。

| 命令 | 结果 |
| --- | --- |
| `node scripts/release-local.mjs` | 只构建、签名和验签，产物保存在 `target/local-release/v版本号/提交SHA/` |
| `node scripts/release-local.mjs --upload-only` | 复用同一提交的本地产物，上传、生成说明并正式发布，无需再次编译 |

脚本按 Actions 的锁文件安装依赖，初始化子模块和前端资源，运行更新器测试。三个平台依次构建，分别生成 Windows x64 NSIS EXE、macOS ARM64 DMG 和 Android ARM64 APK。Android 工程只在临时副本中重新生成。脚本核对 v0.13.0 的 Android 签名证书指纹，并用客户端内置公钥校验三个安装包各自的 `.sig`。更新签名独立于 Windows Authenticode、Apple Developer ID 和公证。

发布固定指向 `gbandszxc/readest-lite`。脚本用 `gh` 创建草稿，核对六个远端附件与本地文件的 SHA-256，然后调用本机 Codex CLI，根据上次正式版到当前提交的提交标题和文件变更统计撰写中文更新列表。下载链接、完整变更链接和升级提示由脚本填入，最后公开 Release。

**中断后**，保留本地输出目录，在相同提交上运行 `--upload-only`。已上传且校验通过的附件会跳过。若草稿指向其他提交、附件有冲突、同名标签已存在或版本已发布，脚本会停止。先在 GitHub 检查冲突原因，脚本不会覆盖已有附件或编辑正式版。

## 首次准备

使用 Node.js 24、项目指定的 pnpm、Xcode、Rust stable 和 JDK 17。Windows 按 [Tauri 跨平台构建说明](https://v2.tauri.app/zh-cn/distribute/windows-installer/) 使用 cargo-xwin。首次构建需要联网下载 Windows SDK、Rust 和 Gradle 依赖。

```sh
brew install gh llvm lld nsis minisign cmake nasm openjdk@17
export PATH="$(brew --prefix llvm)/bin:$(brew --prefix lld)/bin:$PATH"
export JAVA_HOME="$(brew --prefix openjdk@17)/libexec/openjdk.jdk/Contents/Home"
rustup target add aarch64-apple-darwin aarch64-linux-android x86_64-pc-windows-msvc
cargo install --locked cargo-xwin
```

将上面的 PATH 和 JAVA_HOME 设置保存在本机 shell 配置中。若已安装其他 JDK，可在下方的发布配置文件中单独指定 JDK 17 的绝对路径。

通过 Android Studio 的 SDK Manager 安装 Android SDK Command-line Tools (latest)，再运行以下命令。也可直接在 SDK Manager 中选择相同版本。

```sh
export ANDROID_HOME="$HOME/Library/Android/sdk"
"$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" \
  'platforms;android-36' 'build-tools;36.0.0' 'ndk;28.2.13676358'
```

安装并登录 Codex CLI，用 `gh auth login` 登录有仓库发布权限的账号。可用 `codex login status` 和 `gh auth status` 检查登录状态。`--check` 仅检查本机工具、SDK 和签名配置是否存在，不发起上传或验证密码。

## 签名配置

从原有安全备份取回与 Actions 相同的 Android keystore 和 Tauri 私钥。沿用原密钥才能兼容已安装版本。不要把私钥、密码或配置文件放进仓库。

```sh
mkdir -p ~/.config/readest-lite
touch ~/.config/readest-lite/release.env
chmod 600 ~/.config/readest-lite/release.env
```

编辑该文件，路径填写绝对路径，不展开 `~` 或 `$HOME`。文件中的值优先于环境变量。

```dotenv
ANDROID_KEYSTORE_PATH='/absolute/path/readest-lite.jks'
ANDROID_KEY_ALIAS='原有别名'
ANDROID_KEY_PASSWORD='原有密码'
TAURI_SIGNING_PRIVATE_KEY_PATH='/absolute/path/readest-lite.key'
TAURI_SIGNING_PRIVATE_KEY_PASSWORD='原有密码'
```

也可直接提供 Actions 同名的五个环境变量，用 `ANDROID_KEY_BASE64` 和 `TAURI_SIGNING_PRIVATE_KEY` 的内容替代两个路径。Tauri 私钥没有密码时显式设为 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD=''`。如 Android SDK 安装在其他位置，可在文件中设置 `ANDROID_HOME`。
