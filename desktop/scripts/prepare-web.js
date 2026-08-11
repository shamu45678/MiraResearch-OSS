'use strict'
// 从仓库某个 git ref（分支/HEAD/vX.Y.Z 标签）提取当时的 web/ 目录内容，
// 拷贝到 desktop/web/（该目录被 .gitignore 忽略，属于按需生成的构建产物），
// 并在 ref 形如 vX.Y.Z 时同步 desktop/package.json 的 version 字段，
// 使打包产物（安装包文件名、应用版本号）与对应 git 版本保持一致。

const { execFileSync } = require('node:child_process')
const path = require('node:path')
const fs = require('node:fs')

const ref = process.argv[2] || 'HEAD'
const desktopDir = path.resolve(__dirname, '..')
const repoRoot = path.resolve(desktopDir, '..')
const webOut = path.join(desktopDir, 'web')
const tarName = '.web-archive.tar'

function run(cmd, args, opts) {
  return execFileSync(cmd, args, { stdio: 'inherit', ...opts })
}

fs.rmSync(webOut, { recursive: true, force: true })
fs.rmSync(path.join(desktopDir, tarName), { force: true })

// 全程只用相对路径喂给 git / tar：Windows 上 Git 自带的 tar 是 MSYS 版，
// 遇到带盘符冒号的绝对路径（如 C:\Users\...）会误判成远程主机地址而报错，
// 相对路径（配合 cwd）在 Windows / macOS / Linux 下都不会有这个问题。
const relTarFromRepo = path.relative(repoRoot, path.join(desktopDir, tarName))
run('git', ['archive', '--format=tar', `--output=${relTarFromRepo}`, ref, '--', 'web'], { cwd: repoRoot })

if (!fs.existsSync(path.join(desktopDir, tarName)) || fs.statSync(path.join(desktopDir, tarName)).size === 0) {
  throw new Error(`git archive 未能从 ${ref} 提取到 web/ 目录内容`)
}

run('tar', ['-xf', tarName, '-C', '.'], { cwd: desktopDir })
fs.rmSync(path.join(desktopDir, tarName), { force: true })

if (!fs.existsSync(path.join(webOut, 'index.html'))) {
  throw new Error(`提取完成但 ${webOut} 下未找到 index.html，请确认 ${ref} 是否包含 web/ 目录`)
}

const pkgPath = path.join(desktopDir, 'package.json')
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'))
const tagMatch = /^v(\d+\.\d+\.\d+)$/.exec(ref)
if (tagMatch) {
  pkg.version = tagMatch[1]
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n')
  console.log(`[prepare-web] ${ref} -> desktop/package.json version = ${pkg.version}`)
} else {
  console.log(`[prepare-web] ${ref} 不是 vX.Y.Z 标签，保留当前 version = ${pkg.version}`)
}

console.log(`[prepare-web] 已将 ${ref} 的 web/ 内容提取到 ${webOut}`)
