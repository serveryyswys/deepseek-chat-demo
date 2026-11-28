declare module '*.module.css' {
  const classes: Record<string, string>
  export default classes
}

declare module '*.css' {}

/** 公开 API 的地址，见 rspack.config.ts 的 createConfig */
declare const __API_ORIGIN__: string

/** 站点标题，来自 .env 的 SITE_TITLE，见 rspack.config.ts */
declare const __SITE_TITLE__: string

/** 应用版本，来自 package.json */
declare const __APP_VERSION__: string

/** 发布提交号，手动维护在 package.json 的 commit */
declare const __COMMIT_HASH__: string

/** 发布提交日期（YYYY-MM-DD），手动维护在 package.json 的 commitDate */
declare const __COMMIT_DATE__: string

/** Prism 语言包通过副作用注册到全局 Prism */
declare module 'prismjs/components/*' {}

/** KaTeX 化学公式扩展通过副作用注册到 KaTeX */
declare module 'katex/contrib/mhchem' {}
