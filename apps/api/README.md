# @lumi/api

NestJS / Fastify 身份 API，当前采用邮箱验证码注册登录。SMTP 负责投递，数据库保存验证码 HMAC、投递与消费状态、发送预算、密文邮箱身份、同意记录和会话。当前生产源码不提供短信接口；旧短信逻辑只保留于测试 fixture。

## 本地运行

使用 Node.js 24+ 和 pnpm 11.25.0。在仓库根目录运行：

```powershell
pnpm dev:api
pnpm dev
```

打开 http://127.0.0.1:5173/login 。Vite /api 代理到本机 4002，浏览器同源携带 Cookie。本地 .env 已配置 SMTP 和独立密钥，不打印真实配置。新环境复制 .env.example 后填写；默认通道 disabled，不会静默使用模拟邮件。

AUTH_DATABASE_DRIVER=pglite 只可用于 development/test，AUTH_DATA_DIR 是持久目录；相对路径相对 apps/api。该目录和 .env 均被 Git 忽略。必须备份数据库与稳定密钥，删除密钥会使已有身份不可检索/解密、会话或挑战失效。本地迁移执行一次并校验 SHA256，不重置已有数据。

生产使用 AUTH_DATABASE_DRIVER=postgres、DATABASE_URL；先由数据库包部署迁移。生产禁止本地 PGlite，要求 HTTPS 来源、Secure Cookie、独立环境命名空间和正式协议版本/HTTPS 链接。这里只部署回环开发入口，不等同生产上线。SMTP 支持 465 TLS 和 587 STARTTLS，证书验证保持启用。

## 接口

全部带 /api/v1 前缀，私有 no-store，成功与错误采用共享外壳。

F04 仅开放社区资料读取，沿用已启用的身份数据库；游戏资料固定返回 null，不读取 UID 密文。本轮不开放资料修改、审核或头像媒体访问。生产须先部署 `20261029170000_profile_publications`，启动检查要求该表存在。默认系统资料之外的旧资料不自动公开，异常旧公开指针使迁移回滚，不能通过删除旧数据或自动批准来绕过。

- GET /auth/config：通道、当前协议版本与 CSRF token，设置 HttpOnly CSRF Cookie。
- POST /auth/email/request：email、purpose=REGISTER 或 LOGIN。返回 challengeId、expiresAt、resendAfterSeconds，绝不返回验证码或账号存在状态。
- POST /auth/email/register：email、challengeId、code、ageBand=AT_LEAST_14、acceptedUserAgreement=true、acceptedPrivacyPolicy=true，以及配置返回的两份版本。
- POST /auth/email/login：email、challengeId、code；LOGIN 不自动注册。
- GET /auth/session：当前可用用户的 id/nickname 或 null。
- GET /me/profile：只通过有效会话读取本人社区资料，返回 publishedProfile 与未公开的 pendingProfile。不能用查询参数指定其他账号。
- GET /users/:userId：允许匿名读取当前公开快照；未知、未公开、受限或删除账号统一404。只返回白名单社区字段，不返回邮箱、设备、待公开值或凭据。两个资料接口均 no-store。
- POST /auth/refresh：空对象请求体；使用当前 HttpOnly Cookie 轮换 Web 会话凭据，返回 user、原 expiresAt；新凭据只在 Set-Cookie 中发放。
- POST /auth/logout：撤销当前服务端会话并删除会话 Cookie。
- GET /me/blocks：本人主动拉黑的20项分页名单；签名cursor绑定当前账号。仅返回目标userId、公开nickname或null、blockedAt和canViewProfile。
- GET /me/blocks/:userId：仅返回本人是否主动拉黑该目标，不返回对方是否拉黑本人。
- PUT /me/blocks/:userId、DELETE /me/blocks/:userId：空对象或无请求体，以当前会话执行拉黑/解除。拒绝自关联、操作者字段与越权参数。新增目标须可用；解除已有不可用目标允许。重复操作幂等，拉黑事务取消双向关注，解除不恢复关注。

所有 POST、PUT、DELETE 必须有配置允许的 Origin、X-CSRF-Token 与匹配 Cookie；不信任客户端 verified 标志。注册在同一事务检查并消费验证码，创建账号、身份、两份同意及会话；任一步失败全部回滚。错误次数在公共错误抛出前提交，第五次错误使挑战失效。SMTP 投递未确认或失败的挑战不可用。

F06沿用现有blocks/follows及保护触发器，不增迁移。关系操作按用户ID有序锁定用户行，并在事务中重新验证/锁定当前会话，避免初次验证后的撤销被绕过；读写均private/no-store。身份数据库生命周期仍由IdentityModule单独管理，BlockModule只引用服务，不重复注册或关闭身份服务。真实评论/报名/通知联动未在本项提前实现。

验证码六位数字、5 分钟有效。同邮箱两用途共享 60 秒、5/小时、10/滑动日预算；来源共享 10/分钟、20/小时、40/滑动日预算，来源只信任直接连接 IP，键为 HMAC。地址规范化与加密/检索使用共享契约；保留加号和点号差异。数据库状态持久化，PostgreSQL 事务锁协调并发；真实 PostgreSQL 多连接并发环境尚待部署验收。

会话最长 30 天，每次服务端读取检查当前账号/会话状态，凭据不存 localStorage。Web refresh API 已接入数据库轮换原语；新旧凭据属于同一会话、设备和族，原创建及到期时间不变，Cookie Max-Age 按数据库剩余期限下取整，不因刷新重新获得 30 天。已消费的旧凭据再次刷新会提交会话族撤销后返回 401，其他设备会话不受影响；失败不换发 Cookie。数据库故障整体回滚，旧凭据不会被错误消费。原生 access/refresh Bearer 流程和安全存储仍未接入。当前开发协议有明确标记，不能视为正式法律文本。社区内容尚未与账号关联。

浏览器在登录后、回到前台/获得焦点及前台每 15 分钟调用刷新；刷新、配置、登录与退出请求由同源 Web Locks 串行化，避免多个标签同时消费共享 Cookie。CSRF 被其他标签覆盖时，仅在 403（身份变更前拒绝）后重新取配置并重试一次；网络结果不确定时不自动重发该次轮换。401 会清除客户端登录展示；临时网络失败保留已知身份，下一前台周期再尝试。后台不轮询。不支持 Web Locks 的浏览器保留既有固定期限 Cookie 会话，停用自动轮换，避免跨标签误撤销。

## 独立管理员认证（F07）

管理员采用独立账号和密码登录，入口5174，API4003 /api/admin/v1；社区5173/4002及 /api/v1 分开。一个Node进程创建两个Nest应用，共用单个身份数据库生命周期。未启用后台时不监听4003。此认证方式依据项目所有者2026-10-30的最新修订。

admin:setup生成被Git忽略的.admin.env，包含ADMIN_ENABLED、ADMIN_API_PORT、ADMIN_ORIGIN和两个独立32字节密钥ADMIN_SESSION_KEY/ADMIN_SIGNING_KEY。配置文件仅接受后台字段，进程环境优先；密钥不得互相复用或复用社区六份认证密钥。Vite禁止读取私密配置及.local目录。

可信离线工具admin:bootstrap仅为项目所有者指定的已注册可用用户授予首位SUPER_ADMIN；同目标幂等，其他管理员或撤销历史阻止再次初始化。随后admin:provision从终端读取独立密码，只绑定已有有效角色的用户，不授予角色或覆盖凭据。PGlite配置前必须正常关闭API，输入密码前后均检查端口，避免并发打开同一目录。详见[管理端配置说明](../admin/README.md)。

后台接口（均no-store）：

- GET /auth/config：后台状态及独立CSRF挑战。
- POST /auth/login：严格接受loginName/password，验证成功设置独立HttpOnly Cookie，响应只含身份与范围。
- GET /auth/session：当前实际角色范围及会话；失效清Cookie，状态轮询不延长闲置期限。
- POST /auth/reauthenticate：只接受password，验证后轮换令牌，原始到期不延长。
- POST /auth/logout：撤销当前后台会话，不退出社区。
- GET /auth/audit：本人20项安全审计，签名游标绑定管理员与环境。

所有写请求要求精确Origin和独立签名CSRF；Cookie限定后台路径、HttpOnly、Strict，正式环境Secure。后台与社区凭据格式、HMAC密钥和命名空间分开。密码scrypt N=32768/r=8/p=3、随机盐，12–128字符；未知账号执行等成本虚拟校验。输入格式400、因子错误401、权限403、超预算429，网络不确定不自动重发写请求。

会话绝对8小时、闲置30分钟、近期密码认证5分钟。账号/直接来源15分钟最多5/30次认证尝试，成功也计入。服务端按用户、管理账号、会话顺序锁定并查询实际角色；账号停用、角色或密码变更撤销会话。内部范围校验支持本人审计、指定板块、资料审核及超级管理员近期密码认证；后续业务写入须在自身事务中再次校验并与变更/审计原子提交。

认证/重新认证/退出和审计同事务，审计失败不发凭据。本人审计只输出白名单字段及脱敏状态，数据库触发器拒绝更新或删除。当前不提供实际业务审核、在线角色管理、私人资料导出、自助密码恢复及完整审计保留流程。

升级应用20261030110000_admin_password_only，保留现有密码哈希和角色，移除旧字段并撤销升级前后台会话；已应用的历史迁移不可删除或修改校验和。配置与历史备份由负责人保管。

## 验证命令

```powershell
pnpm --filter @lumi/api test
pnpm --filter @lumi/api typecheck
pnpm --filter @lumi/api test:email:http
pnpm --filter @lumi/api test:session:http
pnpm --filter @lumi/api verify:smtp
```

HTTP 测试使用注入的测试发件器，编译后走真实回环 HTTP，并重开持久数据库验证登录恢复、重放拒绝和退出，不发邮件。verify:smtp 只检查连接与认证，不发送邮件、不输出收件地址、验证码或授权码。运行输出只包含通过标记。真实收信由用户在页面点击获取验证码验收。

test:session:http 使用隔离持久化数据库和测试密钥，不读取 .env、不发邮件；验证编译后 Cookie 轮换、数据库重开后新凭据有效及旧凭据重放撤销。真实 PostgreSQL 多连接仍属环境待验收，不能用 PGlite 测试替代。

## 登录设备管理移除记录

2026年11月11日按用户要求移除F02。登录设备列表及按设备撤销接口均已移除。登录、刷新、当前会话退出以及账号停用时的会话撤销继续由身份模块处理。

默认健康路径 GET /health/live 只表明进程存活；没有把进程存活当作所有依赖已就绪。旧短信 SQL 和 ADR 保持历史原样，sms_cn 绝不改名为 email 或自动转换密文。

## 验证码邮件样式

SMTP 注册、登录邮件统一采用用户选定的 B 版原画欢迎信：浅紫背景、奶白正文、官方横幅与 Logo、大号可复制验证码、五分钟有效期、安全提示与浅紫底纹。用途与六位数字由实际投递参数渲染，保留前导零；验证码不会放入图片或预览摘要。模板位于 src/identity/verification-email.ts，保留纯文本替代正文。

四张素材通过 CID 内嵌，数据共约 167 KB；不引用站点域名、localhost 或 CDN。服务初始化时读取固定素材 Buffer，邮件禁用 Nodemailer 的文件与 URL 读取。`pnpm build` 会复制素材到编译产物；部署需携带完整 dist/ 目录。既有 SMTP 配置无需改变，已运行的 API 服务需要重启/热更新后使用新模板。

在仓库根目录运行 `pnpm --filter @lumi/api preview:email`，离线生成 artifacts/qa/email-template/login.html、register.html 以及对应 .eml。它们使用固定展示数字和保留域名收发地址，真实 MIME 组装走 stream transport，不读取 .env、不连接 SMTP、不发送邮件。可用 HTML 预览正文，或用邮件客户端打开 .eml。生产发送仍由 /auth/email/request 触发。

顶部发件人头像由 QQ 邮箱等客户端控制，不属于正文 HTML 或 SMTP 的头像参数。选定稿的 C 版圆形品牌头像是目标视觉，后端不能保证设置它。实际 QQ 邮箱电脑与手机收信效果仍需从正常注册/登录入口获取验证码验收；本地浏览器截图不代表邮箱客户端渲染已通过。

样式仅附加于本项目 /auth/email/request 触发的注册/登录验证码消息，不修改 QQ 邮箱账号的默认写信样式、签名或头像。通过 QQ 邮箱网页、App 或其他程序发送的普通邮件不经过本模板，继续按它们各自的编辑器内容发送。已收到的历史邮件不会随着模板更新而改变。

若修改后仍收到旧纯文本邮件，先确认本机 4002 的实际进程是否重启。`pnpm --filter @lumi/api start` 运行编译产物但不会自动重载；重新构建 dist 不会更新它已经加载的模块。本轮排查发现 11:30 启动的进程仍在运行，已于 13:47 只重启本项目 API；健康检查和 5173 前端代理返回 200。后续开发可使用 `pnpm dev:api` 的监听模式；运行生产入口时则在构建后重启 API。
# S2-2 提问单图（开发／测试）

`main.ts`仅在development/test中装配QuestionMediaService，与S2-1提问共用既有身份数据库。增量迁移为`20261104100000_question_images`；本地升级应停止原API、持生命周期独占锁备份后应用，避免多个进程打开PGlite。私有开发存储、上传接口、图片子进程与生产边界见[媒体模块说明](src/media/README.md)。生产对象存储及内容审核仍待后续接入。


## S2-6 公开提问读取

development/test中与真实提问服务一同装配PublicQuestionService：GET /api/v1/posts?cursor、/posts/:id、/posts/:id/image。列表20项签名分页；图文及公开列表统一核验当前作者、帖子、审核版本、发布事实和全部配图。待审、驳回、隐藏、删除及作者停用返回404，无私人字段／原图；全路由no-store。不读取Cookie身份，游客与其他账号结果相同。正文或媒体技术状态不满足时整帖拒读；旧作者私有路径仍保持原权限。

Web3000通过同一接口做动态SSR与同源图片代理；mobile5173真实路径/questions和/questions/:id，不与本机演示/posts混用。无新迁移，生产入口仍关闭，详细边界见ADR-0023。


## S2-7 举报与回执

development/test中POST /api/v1/reports、GET /api/v1/me/reports、POST /api/v1/posts/:id/block-author要求有效本人身份和预期账号条件，写入保护Origin/CSRF。独立后台/api/admin/v1/reports仅全局REVIEW_POSTS，可聚合处理并原子隐藏。迁移20261105140000_post_reports增加不可变举报输入、连续处理事件、回执幂等和后台审计动作；生产未装配。详细字段、限流与边界见ADR-0024。


## S3-1 五类帖子模板

`POST /api/v1/posts`接受GUIDE、QUESTION、PET、HOME、CHAT及按类型允许的gameplay／direction。`GET /me/posts`、`GET /me/posts/:id`、`GET /me/posts/:id/status`和`POST /me/posts/:id/revisions`是既有本人提问能力的通用别名，鉴权、预期账号、Origin／CSRF、If-Match、幂等规则沿用。旧POST /questions仅接受旧字段，默认QUESTION，不可用它变更类型。修订不能换类型或配图，公开指针切换包括模板字段。迁移20261106120000新增不可变修订模板JSON与延迟必填约束，不改历史迁移和旧记录。所有五类仍仅开发／测试装配，单图纯文字，详见ADR-0026及docs/07。
## S3-4-1 最新公开列表

`GET /api/v1/posts` 默认 `sort=latest`，可组合 `type=GUIDE|QUESTION|PET|HOME|CHAT`、`version`、`gameplay` 与 `cursor`。文字筛选是最多60码点的完整名称，游标签名绑定全部规范化筛选；修改筛选时不能沿用旧游标。每页20条，按发布时间的完整微秒精度及UUID降序读取，升级前的旧游标返回400，需从第一页开始。

公开列表增加安全摘要和作者公开昵称，继续逐次核验公开修订、作者与全部媒体，不读取Cookie或私人资料。没有数据库迁移或新写接口；构建后需重启已编译API才能生效。首页和 `/questions` 已共用该列表，原示例首页在 `/local/community`。推荐、关注流和板块／标签仍未接入，详见 [ADR-0029](../../docs/adr/0029_真实首页最新列表与返回恢复.md)。


## S3-4-2 真实关注与本人关注流

GET／PUT／DELETE `/api/v1/me/follows/:id` 只返回本人outgoing following状态；GET `/api/v1/me/feed` 默认sort=following并支持现有筛选／分页。所有接口须Cookie有效会话与X-Expected-Account，写入另须Origin／CSRF和空对象。按用户ID顺序锁定后事务内重验身份，拉黑拒绝关注，解除不恢复；本人关注流复用公开谓词并过滤双向拉黑，游标签名绑定本人。公共/posts仍只接受latest，传following返回400；不会把私人关系加入公共SSR。无新增迁移，编译API需重启；生产装配边界不变。详见[ADR-0030](../../docs/adr/0030_真实关注操作与关注内容流.md)。


## S3-4-3 规则推荐及运营权重

公共 `/api/v1/posts?sort=recommended` 和本人 `/api/v1/me/feed?sort=recommended` 复用公开谓词；本人推荐附加双向拉黑过滤，不要求先关注。完整度／当前修订精选／时间衰减在数据库用bigint算分，签名游标固定asOf与配置版本，30分钟有效；改版后旧分页400重开。独立后台 `/api/admin/v1/recommendation` GET／POST及 `/preview/:id` 仅全局运营／超级管理员，必须预期管理员头，写入还须Origin／CSRF和expectedRevision。新增不可变配置历史、唯一head及RECOMMENDATION_UPDATED审计，保存同事务；增量迁移20261108100000_recommendation_rules需按独占备份流程升级本地库。首版缺少真实活跃度／有帮助因子，见[ADR-0031](../../docs/adr/0031_规则推荐运营权重与精选审计.md)。

## S3-4-4 板块与标签

`GET /api/v1/post-taxonomy` 仅返回catalogued板块与标签字典及启用状态，不暴露内部板块。公共/posts与本人/feed的既有排序增加 `board`、`tag` UUID条件，按当前公开修订组合过滤，签名游标绑定分类。新建/posts与修订/me/posts/:id/revisions可传可选boardId和最多5个不重复tagIds，事务内锁定核验，分类随不可变修订审核；停用／未知项返回422，成功幂等重放不受后续停用影响。新迁移 `20261108120000_post_taxonomy` 追加字段与关系及延迟集合核对，历史内部板块不自动公开、帖子不自动归类。升级需在API关闭且持独占锁时先完整备份；本机工具及证据在artifacts/qa/post-taxonomy，见[ADR-0032](../../docs/adr/0032_板块标签与公开修订筛选.md)。后台字典维护与板块权限扩展另行实施。

## S3-5-1 文字评论与两级回复

后续 S3-7-1 增加 `GET /me/comments/:id/appeal-target`、`POST /me/comments/:id/appeals`（expectedVersion、reason）和 `GET /me/comment-appeals`（cursor）。仅当前有效账号可读取/申诉本人的评论，不依赖原帖公开；仅当前 REJECTED/HIDDEN 处理版本接受新申诉。Origin、CSRF、X-Expected-Account 均校验，按账号锁和唯一(comment_id,decision_version)永久去重；同说明重试返回原回执，不同说明409，新申诉每分钟最多5份。迁移 `20261111120000_comment_appeals` 保存原处理事件关联和不可变快照，SQL校验作者、版本及原因；每页20份，游标绑定账号及申诉用途。暂未提供后台复核接口，不自动恢复评论或伪造处理进度。

comments模块提供公开GET /posts/:id/comments（root、cursor）、个性化GET /me/posts/:id/comments与本人/mine、POST /posts/:id/comments（body、parentId）、POST /me/comments/:id/withdraw（expectedVersion）。新提交要求会话／预期账号／Origin／CSRF／幂等键，按账号每分钟最多10条；每页20条，游标绑定帖子／根／账号／模式。回复保留真实parent与同帖root，公开读取复用帖子实时谓词并脱敏不可见评论；写入及批准重新核对账号、父根和双向拉黑。

后台comment-reviews使用全局REVIEW_POSTS权限、X-Expected-Admin与expectedVersion，审核理由必填；状态、不可变事件及审计同事务。迁移20261109090000_text_comments追加评论／正文修订／提交键／审核事件及SQL约束，本项固定正文修订1、没有编辑或图片接口。只在现有development／test受控装配中启用；升级先正常停API、持独占锁完整备份再追加迁移。细节见[ADR-0033](../../docs/adr/0033_文字评论两级回复与人工审核.md)及artifacts/qa/comments。


S3-5-2：新增comment-reports及后台comment-report-cases模块，GET /me/comments/:id/report-target、POST /comment-reports、GET /me/comment-reports；后台GET /comment-report-cases、POST /comment-report-cases/:id/decide。双版本条件、原样幂等、本人隐私、角色重验及事务隐藏见ADR-0034；迁移20261109110000_comment_reports需先停API独占备份。


S3-5-3新增QuestionResolutionService与ResolutionModule：GET /posts/:id/resolution、GET/POST /me/posts/:id/resolution。只有QUESTION作者可用ACCEPT/CLEAR/RESOLVE改变状态，写入须expectedVersion、CSRF、预期账号及幂等键；自答转RESOLVE_SELF。迁移20261109130000_question_resolutions提供同帖唯一采纳、不可变事件和失效触发器；升级需先正常关闭API、持独占锁备份。见ADR-0035。

S3-7-2新增AdminCommentAppealService：后台`GET /comment-appeals?state=SUBMITTED&cursor=…`、`POST /comment-appeals/:id/decide`（expectedVersion、expectedCommentVersion、action=uphold/overturn、reason），以及申诉专属配图`GET /comment-appeals/:id/images/:position`。使用全局REVIEW_POSTS权限、Origin/CSRF、X-Expected-Admin和事务内权限复验。按原处理版本以前的审核事件排除参与人，并排除评论作者；同一复核人、相同请求永久幂等，其他终结请求409。撤销原处理时仅在原处理仍为当前版本的情况下移回PENDING_REVIEW；否则只结束该申诉并明确保留后续状态。迁移20261111140000_comment_appeal_reviews增加申诉版本与不可变复核记录、独立性校验、终结结果/恢复事件约束和COMMENT_APPEAL_REVIEWED审计。原迁移不改写，升级前正常关闭本机API并独占备份。


## S3-8-2 页面交互白名单与去重

`POST /api/v1/me/client-interactions` 仅接收 `{eventId,kind:'FEED_VIEWED'}` 或 `{eventId,kind:'POST_VIEWED',postId}`，两个ID严格UUIDv4；其他字段/事件类型拒绝400。要求当前Cookie、Origin/CSRF与X-Expected-Account，事务中按用户ID排序锁定访问者/作者并重验会话。POST目标重新核对真实公开谓词及双向拉黑，不可读返回404。按(actor_id,event_id)唯一，同payload重试200，改目标或类型409；原回执在目标后续隐藏时仍可原样确认，不返回旧正文。新事件每账号每分钟60条（含排除回执），旧键重试不重复占预算。

服务端生成时间。TEST/BOT/ABUSE标记覆盖访问者和详情作者，存为EXCLUDED且解除标记不补入；后续账号/公开/拉黑/排除变化由analytics_current_client_events动态过滤。客户端统一返回 `{eventId,accepted:true}`，不披露RECORDED/EXCLUDED、参与人或类别；accepted只确认接收，不证明真实浏览或正式指标资格。analytics_client_events与服务端analytics_fact_events分表，客户端不能上报发布/采纳事实。新增迁移20261112090000_client_interactions；沿用开发/测试真实社区模块受控装配，不新增匿名会话、管理界面或公网统计查询。升级前需正常关闭本机API、持锁备份。

S3-8-3通过数据库触发器将现有HelpfulService的真实GUIDE/ANSWER首次标记，同事务捕获为HELPFUL_MARKED服务端事实。源事件UUID/时间由数据库生成，业务重放不新增，失败回滚不留事实，旧反馈不回填。当前分析资格随业务状态、参与账号、双向拉黑与TEST/BOT/ABUSE排除重算；原反馈回执、按钮、幂等键和公开计数保持原规则。无新路由、通知或用户自报事实接口。升级需正常停止API后持锁备份；迁移说明见packages/database/README.md。

S4-1资料存储基础提供可信内部importWikiCatalog/readCatalogEntry，随机UUID绑定BWIKI页ID，旧链接别名保留；完整快照与逐条修订不可变，仅为IMPORTED候选，不自动审核发布或替换图鉴数据源。离线`pnpm catalog:import`要求API正常关闭和API已构建，锁内自动备份后迁移/导入；详见packages/database/README.md。当前没有资料写入/读取公网路由或后台审核入口，用户昵称/简介审核继续独立运行。

S4-2新增AdminCatalogService/AdminCatalogModule，独立后台GET /api/admin/v1/catalog?q=&cursor=、/catalog/:id?revision=N、/catalog/:id/revisions?cursor=；没有社区端装配或写接口。READ_CATALOG仅GLOBAL DATA_EDITOR/SUPER_ADMIN，在withPermission事务中重验会话、账号及角色，并核对X-Expected-Admin；错账号412，无会话401，权限不足403。列表20项UUID正序、名称literal子串/精确别名/UUID；历史20项内部修订倒序。HMAC游标使用独立域，绑定管理员和查询，历史另绑定条目，篡改/跨筛选/跨账号/跨对象400。仅返回受契约约束的资料展示字段和来源元信息，不返回完整导入批次或任意JSON。所有候选仍IMPORTED，不增加审核结论。沿用开发/测试受控装配；S4-1“无后台入口”为当时边界，以本项内部核对入口为最新实现，仍无公网资料接口。无数据库结构迁移。

S4-3增加AdminCatalogEditService，GET catalog/:id/edits读取最新{version,latest}、GET catalog/:id/edits/:version读单版，POST catalog/:id/edits提交。AdminModule第9参数catalog启用时自动装配编辑服务，仍仅开发/测试独立后台，不装配社区端。EDIT_CATALOG与READ_CATALOG同属GLOBAL DATA_EDITOR/SUPER_ADMIN；Origin/CSRF、预期管理员、Idempotency-Key、事务内会话/角色重验不可省略。

写入锁定操作者再锁条目，核对expectedVersion和baseRevisionNo。每管理员每分钟最多10份新提交；原样键重放绕过新版本预算并返回原记录当前状态，异体或跨目标409。不同键完全相同最新内容拒绝409。payload只允许本轮基础字段，证据URL只作文本和明确链接，不自动请求外部URL；状态仅PENDING_REVIEW/SUPERSEDED，不返回伪造发布回执。新增成功审计CATALOG_EDIT_SUBMITTED与提交同事务；失败全部回滚。新迁移20261114090000_catalog_edit_submissions，升级前正常停API并持锁备份，禁止覆盖旧导入来源。
