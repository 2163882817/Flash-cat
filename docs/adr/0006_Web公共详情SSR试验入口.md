# ADR-0006：Web 公共详情 SSR 试验入口

日期：2026年10月28日。范围：S0-7-1，只交付 Web 工程入口与公共详情技术试验。

## 选择与边界

依据《03_开发技术文档》第 2、4、5.1 节及《05_功能开发顺序》S0 第 7 项，采用 Next.js App Router，保留服务端运行能力。新增 apps/web，不替换 apps/mobile 的 Vite 客户端。Next.js 固定为 16.4.3，React 与 React DOM 固定为既有的 19.3.1；TypeScript、Vitest 与类型声明复用当前锁定版本。新增 server-only 限定样例读取模块只在服务端引用。

Web 本机端口 3000，原社区演示继续使用 5173；`pnpm dev:web` 与 `pnpm dev` 分别启动。只有阅读样例首页、一个动态帖子详情与统一失效页。样例明确标注固定测试内容，不连接数据库或 API，不把请求失败回退为演示成功。

页面沿用 DESIGN.md 的浅紫、奶白、棕色和规整中文阅读排版。原有首页、图片、互动和存储均不迁移；当前 Web 主题值依据既定规范就地定义，后续抽取 packages/ui 时统一，不跨应用引用客户端模块。

## 公开数据与渲染

`/posts/:id` 按请求渲染，不做静态导出或生成固定帖子列表。样例读取器只从固定对象投影 PUBLISHED 的当前修订，待审、隐藏、删除和未知对象均不读取正文并返回相同失效页与 404。版本适用性保持独立，不作为发布许可。该筛选只验证路由边界，不代替完整权限、账号状态、审核和拉黑判断。

页面与 generateMetadata 使用同一公开读取规则；初始 HTML 应包含语义化 h1、正文段落、time、来源链接、标题和 description。段落作为 React 文本节点，拒绝 arbitrary HTML 注入；来源限定无凭据 HTTPS。日期使用 UTC 输入、Asia/Shanghai 展示。

htmlLimitedBots 设置为匹配所有请求，让本次样例的元数据随初始 HTML 返回，也使失效对象在响应提交前被检查。没有 loading.tsx 或自定义流式边界。本次默认 no-store，不设置共享内容缓存。

所有样例使用 noindex/nofollow。正式域名、canonical、sitemap、公开缓存与撤销策略需在真实 API 接入后单独验证；不能把样例的元数据结果宣传为正式社区 SEO 已完成。

## 验证与后续

规则测试覆盖非公开状态提前拒绝、无公开修订、字段白名单、来源协议和不可变输出。HTTP 探针启动已构建应用，直接 fetch 并剔除 script 检查实际 HTML，不运行 JavaScript；另外核对元数据、上海时间、缓存头、noindex 与六类失效路径的 HTTP 404。探针只绑定临时 127.0.0.1 端口并在结束后关闭。

根检查加入 Web 规则测试、类型检查及构建，`pnpm check:web:ssr` 提供独立构建与 HTTP 验收。实际结果见[工程进度](../07_开发进度与验收.md)。真实 API、全部页面迁移、认证凭据传递、服务异常与缓存撤销均待后续业务切片；Android 最小壳与 iOS 工具链清单作为下一小项继续。

依据：[Next.js 安装](https://nextjs.org/docs/app/getting-started/installation)、[服务端组件](https://nextjs.org/docs/app/getting-started/server-and-client-components)、[元数据](https://nextjs.org/docs/app/api-reference/functions/generate-metadata)、[Next.js 16.4.3 官方包元数据](https://registry.npmjs.org/next/16.4.3)。
