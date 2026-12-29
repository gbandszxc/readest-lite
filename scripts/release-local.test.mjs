import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'lite-release-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = (path, data) => writeFileSync(join(root, path), data, { mode: 0o700 });
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  mkdirSync(join(root, 'scripts'));
  mkdirSync(join(root, 'apps/readest-app/src-tauri/src'), { recursive: true });
  file('scripts/release-local.mjs', readFileSync(new URL('./release-local.mjs', import.meta.url)));
  file('apps/readest-app/package.json', '{"version":"0.14.0"}');
  const key = Buffer.from('comment\npublic-key\n').toString('base64');
  file('apps/readest-app/src-tauri/src/release_update.rs', `const PUBLIC_KEY: &str = "${key}";`);
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Tester');
  git('config', 'user.email', 'test@example.org');
  git('config', 'commit.gpgsign', 'false');
  git('add', '.');
  git('commit', '-qm', 'previous');
  git('tag', 'v0.13.0');
  git('commit', '--allow-empty', '-qm', 'fix: improve bookmarks');
  const sha = git('rev-parse', 'HEAD');
  git('config', `url.${root}.insteadOf`, 'https://github.com/gbandszxc/readest-lite.git');
  const out = join(root, 'target/local-release/v0.14.0', sha);
  mkdirSync(out, { recursive: true });
  for (const suffix of ['windows-x86_64.exe', 'android-arm64.apk', 'macos-arm64.dmg']) {
    const path = join(out, `Readest-Lite-0.14.0-${suffix}`);
    writeFileSync(path, suffix);
    writeFileSync(path + '.sig', Buffer.from('signed').toString('base64'));
  }
  file('minisign', '#!/bin/sh\nexit 0\n');
  file('codex', `#!/bin/sh
[ -z "$TAURI_SIGNING_PRIVATE_KEY" ] || exit 4
cat > "$HOME/prompt"
while [ "$1" != "-o" ]; do [ $# -gt 0 ] || exit 5; shift; done
echo "$CHANGE" > "$2"
`);
  file('gh', `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
const draft = process.env.HOME + '/draft';
const save = data => fs.writeFileSync(draft, JSON.stringify(data));
fs.appendFileSync(process.env.HOME + '/calls', args.join(' ') + '\\n');
if (args[0] !== 'release') process.exit(9);
switch (args[1]) {
  case 'list':
    console.log(JSON.stringify([{tagName:'v0.13.0', isLatest:true}, ...(fs.existsSync(draft) ? [JSON.parse(fs.readFileSync(draft))] : [])]));
    break;
  case 'create':
    save({ tagName:args[2], isDraft:true, targetCommitish:args[args.indexOf('--target')+1], assets:[] });
    break;
  case 'upload': {
    const data = JSON.parse(fs.readFileSync(draft));
    for (const path of args.filter(x => x.startsWith('/'))) {
      const digest = 'sha256:' + require('node:crypto').createHash('sha256').update(fs.readFileSync(path)).digest('hex');
      data.assets.push({ name:require('node:path').basename(path), digest, state:'uploaded' });
    }
    save(data);
    break;
  }
  case 'view': console.log(fs.readFileSync(draft,'utf8')); break;
  case 'edit': fs.copyFileSync(args[args.indexOf('--notes-file')+1],process.env.HOME+'/published'); break;
  default: process.exit(6);
}`);
  const run = (change = '- 改善书签体验。') => spawnSync(process.execPath,
    ['scripts/release-local.mjs', '--upload-only'], {
      cwd: root, encoding: 'utf8',
      env: { HOME: root, PATH: root + ':' + process.env.PATH, CHANGE: change, TAURI_SIGNING_PRIVATE_KEY: 'secret' },
    });
  return { root, out, file, run, git, read: (name) => readFileSync(join(root, name), 'utf8') };
}

test('说明为空时保留草稿，重试复用六个附件并按上次发布范围生成中文说明', (t) => {
  const { run, root, read } = fixture(t);
  assert.notEqual(run('').status, 0);
  assert.ok(!existsSync(join(root, 'published')));
  assert.equal(JSON.parse(read('draft')).assets.length, 6);
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.match(read('prompt'), /fix: improve bookmarks/);
  assert.match(read('published'), /改善书签体验/);
  assert.equal(read('published').match(/releases\/download\/v0\.14\.0\//g).length, 3);
  assert.equal(read('calls').match(/release upload/g).length, 1);
  assert.match(read('calls'), /release edit .*--draft=false/);
});

test('拒绝缺少签名的安装包', (t) => {
  const { run, root, out } = fixture(t);
  rmSync(join(out, 'Readest-Lite-0.14.0-macos-arm64.dmg.sig'));
  const result = run();
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /macos-arm64.dmg.sig/);
  assert.ok(!existsSync(join(root, 'draft')));
});

test('同版本已发布或草稿指向另一提交时禁止修改', (t) => {
  const { file, run, read } = fixture(t);
  file('draft', JSON.stringify({tagName:'v0.14.0',isDraft:false}));
  assert.notEqual(run().status, 0);
  assert.doesNotMatch(read('calls'), /release (create|upload|edit)/);
  file('draft', JSON.stringify({tagName:'v0.14.0',isDraft:true,targetCommitish:'wrong',assets:[]}));
  assert.notEqual(run().status, 0);
  assert.doesNotMatch(read('calls'), /release (create|upload|edit)/);
});

test('草稿已有附件内容不一致时禁止替换或发布', (t) => {
  const { file, run, read } = fixture(t);
  assert.notEqual(run('').status, 0);
  const draft = JSON.parse(read('draft'));
  draft.assets[0].digest = 'sha256:changed';
  file('draft', JSON.stringify(draft));
  file('calls', '');
  const result = run();
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /草稿附件/);
  assert.doesNotMatch(read('calls'), /release (create|upload|edit)/);
});

test('在副本中按三个目标打包，签名配置不进入源码或其他命令', {
  skip: process.platform !== 'darwin' || process.arch !== 'arm64',
}, (t) => {
  const { root, git, file, read } = fixture(t);
  const android = 'apps/readest-app/src-tauri/gen/android';
  mkdirSync(join(root, android), { recursive: true });
  file(android + '/template', 'original');
  git('add', android);
  git('commit', '-qm', 'add template');
  file(android + '/template', 'local change');
  for (const path of ['ndk/28.2.13676358', 'platforms/android-36', 'build-tools/36.0.0']) {
    mkdirSync(join(root, path), { recursive: true });
  }
  for (const cmd of ['cargo-xwin', 'clang-cl', 'lld-link', 'llvm-lib', 'makensis']) {
    file(cmd, '#!/bin/sh\nexit 0');
  }
  file('platforms/android-36/android.jar', '');
  file('build-tools/36.0.0/apksigner', '#!/bin/sh\necho "Signer #1 certificate SHA-256 digest: 60b2b6dbba84a1c75505448d1af27a93f7a938062edc21b37879728e25f85e86"');
  file('release', 'JAVA_VERSION="17.0.1"');
  file('rustup', '#!/bin/sh\necho "x86_64-pc-windows-msvc\naarch64-apple-darwin\naarch64-linux-android"');
  file('pnpm', `#!/bin/sh
set -e
echo "$*" >> "$HOME/build-log"
if [ "$1 $2" = 'tauri signer' ]; then
  test "$TAURI_SIGNING_PRIVATE_KEY" = secret
  echo c2ln > "$4.sig"
  exit 0
fi
test -z "$TAURI_SIGNING_PRIVATE_KEY$ANDROID_KEY_PASSWORD"
case "$*" in
  'tauri build --target x86_64-pc-windows-msvc --bundles nsis --runner cargo-xwin')
    dest=../../target/x86_64-pc-windows-msvc/release/bundle/nsis/test.exe ;;
  'tauri build --target aarch64-apple-darwin --bundles dmg')
    dest=../../target/aarch64-apple-darwin/release/bundle/dmg/test.dmg ;;
  'tauri android init --ci') mkdir src-tauri/gen/android; exit 0 ;;
  'tauri android build -t aarch64 --apk --ci')
    test "$(cat src-tauri/gen/android/template)" = original
    grep -q 'keyAlias=alias' src-tauri/gen/android/keystore.properties
    dest=src-tauri/gen/android/app/build/outputs/apk/universal/release/app-universal-release.apk ;;
  *) exit 0 ;;
esac
mkdir -p "$(dirname "$dest")"
echo ok > "$dest"
`);
  const result = spawnSync(process.execPath, ['scripts/release-local.mjs', '--publish'], {
    cwd: root, encoding: 'utf8',
    env: {
      HOME: root, PATH: root + ':' + process.env.PATH, CHANGE: '- 改善书签体验。',
      JAVA_HOME: root, ANDROID_HOME: root, ANDROID_KEY_ALIAS: 'alias',
      ANDROID_KEY_BASE64: 'a2V5', ANDROID_KEY_PASSWORD: 'pass',
      TAURI_SIGNING_PRIVATE_KEY: 'secret', TAURI_SIGNING_PRIVATE_KEY_PASSWORD: '',
    },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(read(android + '/template'), 'local change');
  assert.ok(!existsSync(join(root, android, 'keystore.properties')));
  assert.equal(read('build-log').match(/tauri signer sign/g).length, 3);
  assert.equal(JSON.parse(read('draft')).assets.length, 6);
});

test('生成说明期间远端标签已创建时保留草稿', (t) => {
  const { root, file, run, read } = fixture(t);
  file('codex', read('codex') + '\ngit -C "$HOME" tag v0.14.0\n');
  const result = run();
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /已存在标签/);
  assert.ok(!existsSync(join(root, 'published')));
});
