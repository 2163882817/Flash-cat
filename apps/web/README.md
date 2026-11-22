# @lumi/web

Next.js App Router真实公开提问阅读入口（S2-6），仅供当前开发／受控验收使用。页面通过当前公开API读取，与5173社区客户端分开运行；原固定样例保留于独立namespace，不自动回退。

## 运行

先启动本地API（pnpm admin:start），再运行pnpm dev:web打开 http://127.0.0.1:3000 。或pnpm --filter @lumi/web build后运行pnpm --filter @lumi/web start。默认API为http://127.0.0.1:4002；可在运行进程设置LUMI_PUBLIC_API_ORIGIN，当前只接受不含路径／凭据的本机HTTP origin。

- /：真实公开提问列表与签名分页，空列表明确提示；依赖失败显示读取错误。
- /posts/:id：真实纯文本详情、发布时间、版本、可选安全配图；标题、正文、description与OpenGraph从同一次已鉴权读取生成，关闭JavaScript仍可阅读。
- /posts/:id/image：同源实时鉴权图片代理，只有当前公开帖子可用。不返回原图、存储键或上传授权。
- /samples及/samples/posts/123e4567-e89b-42d3-a456-426614174000：显式固定阅读样例。尾号1／2／3／9仍统一404。原/posts样例ID不再回退到固定数据。

## 验证与边界

pnpm --filter @lumi/web test运行公开投影及API适配规则；typecheck运行next typegen再检查TS，build构建动态服务。pnpm check:web:ssr构建并以临时回环进程验证固定样例的初始HTML与404。真实API＋内存数据库＋Next的图文发布／隐藏集成证据见artifacts/qa/public-reading，未使用实际账号或外发邮件。

真实API每次核验帖子、作者、审核当前版本、发布事实及全部配图安全状态，HTML／元信息不以私人账号会话获取正文。Web不转发Cookie；所有读取no-store，页面force-dynamic／revalidate=0，metadata与正文仅请求内共享。图片原生img展示、禁用Next优化器，不能通过/_next/image缓存绕过隐藏。

未公开、隐藏、删除或作者停用的内容与图片统一拒读；服务不可用不回退演示。noindex/nofollow保留，不虚构正式域名、canonical或站点索引。沿用浅紫、奶白和棕色的既有阅读布局，无未经接入的互动操作。

当前无生产对象存储、生产部署、Android/iOS真机或全阶段M1验收，详见docs/adr/0023_真实提问公开读取与SSR媒体一致鉴权.md。


S3-2：真实公开详情使用受限JSON文档的语义节点渲染，兼容旧纯文字；最多9张图片按序通过 /posts/:id/images/:position 同源代理读取，旧 /image 为位置0兼容入口。每次请求重验API可见性、no-store，隐藏后HTML及所有图片404。链接先显示真实HTTPS网址和核对提示，只有显式确认入口可跳转，不使用innerHTML。本轮本机SSR验收服务在 http://127.0.0.1:3002/ （原3001服务保留）。

S3-4-4：列表和真实详情的初始HTML显示当前公开修订的板块／标签名称，不读取待审分类；API拒读时沿用404／错误处理。2026-11-09本机新版SSR已在 http://127.0.0.1:3000/ 启动，之前3001／3002是历史轮次入口。筛选操作在5173社区客户端，Web阅读端本轮只补分类展示，见ADR-0032。
