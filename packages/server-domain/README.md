# @lumi/server-domain

职责：服务端业务、权限与事务协调。

S4-15开始提供公开读取与索引投影共享的SQL可见性根，以及搜索端点配置验证。API和worker通过workspace:*引用，避免相互依赖编译产物。公开判断仍在请求时对数据库事实执行；共享常量不缓存可见性，也不授予写入权限。

导出：`@lumi/server-domain/public-visibility` 与 `@lumi/server-domain/search-config`。Node原生.mjs及对应.d.mts声明可用于API开发入口与worker，无需预先构建另一个应用。
