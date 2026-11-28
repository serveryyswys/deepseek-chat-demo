import { execSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from '@rspack/cli'
import { rspack, type Configuration } from '@rspack/core'

const dev = process.env.NODE_ENV !== 'production'
const targets = ['chrome >= 105', 'edge >= 105', 'safari >= 16', 'firefox >= 110']
const root = path.dirname(fileURLToPath(import.meta.url))
const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
  version: string
  commit?: string
  commitDate?: string
}
const { version } = pkg

const cssLoader = {
  loader: 'builtin:lightningcss-loader',
  options: { targets },
}

/** 在项目根目录执行 git 命令，取不到（比如源码 zip 里没有 .git）时返回空串 */
const git = (args: string) => {
  try {
    return execSync(`git ${args}`, {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  } catch {
    return ''
  }
}

/**
 * 发布版本信息，按优先级取：
 * 1. SOURCE_COMMIT / SOURCE_DATE 环境变量：打包源码 zip 时用来写入准确提交；
 * 2. 当前 git 仓库的 HEAD：clone 后自己构建时，显示的就是他本地这份代码的提交；
 * 3. package.json 的 commit / commitDate：既无 .git 又没传环境变量时（如直接解压 zip）兜底。
 * 三者都取不到时为空串，「关于」只显示版本号与日期，不会出现错误的提交号。
 */
const release = {
  commit:
    process.env.SOURCE_COMMIT?.trim() || git('rev-parse --short HEAD') || (pkg.commit?.trim() ?? ''),
  date:
    process.env.SOURCE_DATE?.trim() || git('log -1 --format=%cs') || (pkg.commitDate?.trim() ?? ''),
}

/** 读取项目根目录的 .env：KEY=VALUE，# 开头为注释，支持成对引号 */
const loadEnvFile = (): Record<string, string> => {
  const file = path.resolve(root, '.env')
  if (!existsSync(file)) {
    return {}
  }
  const env: Record<string, string> = {}
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) {
      continue
    }
    const match = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(trimmed)
    if (!match) {
      continue
    }
    let value = match[2].trim()
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }
    env[match[1]] = value
  }
  return env
}

// 真实环境变量优先，方便部署时覆盖 .env
const fileEnv = loadEnvFile()
const defaultSiteTitle = process.env.SITE_TITLE ?? fileEnv.SITE_TITLE ?? 'DeepSeek Chat'

type ConfigOptions = {
  /** 公开 API 的地址，注入为 __API_ORIGIN__ */
  apiOrigin?: string
  /** 站点标题，默认读 .env 的 SITE_TITLE */
  siteTitle?: string
  /** 开发服务器配置，支持本地接口代理 */
  devServer?: Configuration['devServer']
}

/** 创建构建配置，支持自定义 API 地址和开发服务器选项 */
export const createConfig = ({
  apiOrigin = 'https://api.deepseek.com',
  siteTitle = defaultSiteTitle,
  devServer,
}: ConfigOptions = {}): Configuration => ({
  mode: dev ? 'development' : 'production',
  entry: './src/main.tsx',
  output: {
    path: path.resolve(root, 'dist'),
    // 运行时按当前脚本地址推导资源路径，file:// 下异步 chunk、字体都按相对位置加载
    publicPath: 'auto',
    filename: 'static/js/[name].[contenthash:8].js',
    chunkFilename: 'static/js/async/[name].[contenthash:8].js',
    cssFilename: 'static/css/[name].[contenthash:8].css',
    cssChunkFilename: 'static/css/async/[name].[contenthash:8].css',
    assetModuleFilename: 'static/media/[name].[contenthash:8][ext]',
    clean: true,
  },
  devtool: dev ? 'cheap-module-source-map' : false,
  // 开发模式预编译异步模块，保持首次加载代码高亮和公式时的页面状态
  lazyCompilation: false,
  resolve: {
    extensions: ['.tsx', '.ts', '.js'],
    // 将 .js 导入路径解析到同名 .ts、.tsx 或 .js 文件
    extensionAlias: { '.js': ['.ts', '.tsx', '.js'] },
  },
  module: {
    // CSS Modules 使用默认导出：`import styles from './x.module.css'`
    parser: { 'css/module': { namedExports: false } },
    generator: { 'css/module': { localIdentName: '[local]-[hash:6]' } },
    rules: [
      { test: /\.module\.css$/, type: 'css/module', use: [cssLoader] },
      { test: /\.css$/, exclude: /\.module\.css$/, type: 'css', use: [cssLoader] },
      {
        test: /\.(j|t)sx?$/,
        exclude: /[\\/]node_modules[\\/]/,
        loader: 'builtin:swc-loader',
        options: {
          jsc: {
            parser: { syntax: 'typescript', tsx: true },
            transform: { react: { runtime: 'automatic', development: dev } },
            externalHelpers: true,
          },
          env: { targets },
        },
        type: 'javascript/auto',
      },
      { test: /\.(woff2?|ttf)$/, type: 'asset/resource' },
    ],
  },
  plugins: [
    // 经典 defer 脚本支持 file:// 页面的资源加载
    new rspack.HtmlRspackPlugin({
      template: './src/index.html',
      scriptLoading: 'defer',
      templateParameters: { siteTitle },
      meta: { 'application-version': version },
    }),
    new rspack.DefinePlugin({
      __API_ORIGIN__: JSON.stringify(apiOrigin),
      __SITE_TITLE__: JSON.stringify(siteTitle),
      __APP_VERSION__: JSON.stringify(version),
      __COMMIT_HASH__: JSON.stringify(release.commit),
      __COMMIT_DATE__: JSON.stringify(release.date),
    }),
    new rspack.CopyRspackPlugin({
      patterns: [
        { from: path.resolve(root, 'LICENSE'), to: 'LICENSE', toType: 'file' },
        // 根目录的 LICENSE 被站点安全规则拦截，另存一份 .txt 供「关于」链接
        { from: path.resolve(root, 'LICENSE'), to: 'static/license.txt', toType: 'file' },
        // 上游与第三方项目的版权声明，随产物一起分发
        { from: path.resolve(root, 'NOTICE'), to: 'NOTICE', toType: 'file' },
      ],
    }),
  ],
  performance: { hints: false },
  devServer: { port: 8090, ...devServer },
})

// eslint-disable-next-line import/no-default-export
export default defineConfig(createConfig())
