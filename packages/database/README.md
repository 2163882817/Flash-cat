# @lumi/database

当前变更（2026-10-30）：email/e1 邮箱注册 API 已事务接入；F04 增加公开快照，F07增加独立管理账号、会话、限流事件与认证审计，共十九张业务表、十一份迁移。历史 sms_cn 迁移/测试保留，手机号 helper 位于 tests/fixtures，不由生产包导出。开发 PGlite 自动应用有校验和的增量；生产 PostgreSQL 仍须先独立部署迁移。当前入口详见 [API 说明](../../apps/api/README.md)，下文手机号记录属于历史设计。

已实现身份/资料 schema、迁移、同意/角色/关系、会话存储/撤销和刷新轮换的数据入口与 SQL 测试。十九张表为 `users`、`login_identities`、`sessions`、`session_refresh_tokens`、`profiles`、`game_profiles`、`consent_records`、`boards`、`roles`、`user_roles`、`follows`、`blocks`、`auth_email_challenges`、`auth_rate_events`、`profile_publications`、`admin_accounts`、`admin_sessions`、`admin_auth_rate_events`、`admin_audit_events`。boards 仅含授权所需的最小标识；媒体、完整资料审核流程待后续小项。

## 工具链与版本

- Prisma 7.10.1。schema 不再携带 `url`，连接串在 [prisma.config.ts](prisma.config.ts) 管理，运行时经 `@prisma/adapter-pg` + `pg` 注入驱动适配器。
- pnpm 白名单（`pnpm-workspace.yaml` 的 `allowBuilds`）已包含 `prisma` 与 `@prisma/engines` 安装脚本；引擎二进制随 npm 包内置，无额外下载域名。
- 生成的客户端位于 `src/generated/prisma`（已被 .gitignore 忽略），fresh clone 后需先执行 `pnpm --filter @lumi/database generate`。

## 命令

```powershell
pnpm --filter @lumi/database validate     # 离线校验 schema
pnpm --filter @lumi/database generate     # 生成客户端（离线）
pnpm --filter @lumi/database test         # 106 项通过；另 2 项服务端集成需 DATABASE_URL
pnpm --filter @lumi/database db:deploy    # 对 DATABASE_URL 执行已提交迁移（需真实数据库）
pnpm --filter @lumi/database db:status    # 查看迁移状态
```

`packages/database/.env`（见 `.env.example`）提供本地连接串，默认与 [infra/.env.example](../../infra/.env.example) 的 PostgreSQL 配置一致。设置 `DATABASE_URL` 但数据库不可达时，集成测试按约定失败退出，不静默跳过或回退演示数据。

## 迁移基线与约束

- `prisma/migrations/0_init/migration.sql` 由 `prisma migrate diff --from-empty` 生成，包含五张表、两个枚举、唯一与普通索引；`migration_lock.toml` 锁定 postgresql。
- `20261028080000_consent_records` 为独立增量迁移，新增同意记录与枚举，保留基线。版本格式 CHECK 手工补入事务化 SQL，Prisma schema 无法表达此 CHECK，后续生成迁移时需保留；由实际 SQL 负向测试覆盖。
- `20261028090000_scoped_roles` 新增最小板块标识、角色字典和角色记录。组合外键、范围/审计 CHECK 与有效授权的两个部分唯一索引防止空范围、重复和不完整记录；迁移只初始化四种角色定义，不创建板块、账号或特权授予。
- `20261028100000_social_relationships` 新增关注/拉黑、唯一与自关联约束、关系保护触发器。手写函数与触发器不由 Prisma schema 表达，后续迁移须保留。
- `20261029090000_session_storage` 增加会话族默认 UUID、用户/设备索引与 RESTRICT 外键，补摘要、标识、寿命 CHECK 以及创建/不可逆撤销/账号状态联动。旧数据不兼容时整项迁移失败并回滚，不自动重写凭据。
- `20261029100000_refresh_rotation` 增加刷新摘要历史、链路与消费标记，每个会话族只对应一个稳定会话；单根/单头的部分唯一索引、保护触发器和轮换函数由 SQL 表达。回填已有初始摘要，不猜测或合并重复 family；不兼容数据导致迁移整体失败。
- `20261029110000_phone_identities` 在现有 login_identities 上增加 sms_cn 格式/命名空间 CHECK、单用户单手机号部分唯一索引和绑定不可变保护，不增表或改列。不兼容旧明文/格式/重复数据使迁移整体失败，不自动加密或删除。
- `20261030090000_admin_auth` 新增四张管理认证表；不初始化管理员或角色授予。密码为带盐scrypt，TOTP加密并绑定账号/用户/环境，成功使用计数不能倒退。管理会话的身份、摘要、原始8小时寿命不可变，撤销不可逆；角色、账号状态及凭据修订联动撤销。审计UPDATE/DELETE由触发器拒绝，认证与对应审计同事务提交；不能据此声称数据库所有者也无法绕过触发器。生产仍需独立最小权限数据库角色和审计保留策略。
- `20261030110000_admin_password_only` 按项目所有者最新要求改为账号密码认证；保留账号、密码哈希和角色，删除上一迁移中的验证器密文及计数，将会话认证时间改为password_verified_at，并撤销旧后台会话。保护触发器同步更新，原密码修订、范围与撤销规则保留；历史审计不可改写。当前模型以全部十一份迁移执行后的schema为准，旧迁移只用于可信重放升级。
- 首次接入真实数据库：`db:deploy` 应用 0_init 及后续全部增量；已有数据库使用 `prisma migrate resolve --applied 0_init` 做基线登记（Prisma 标准流程）。
- `migrate diff` 的重放验证（0_init 与 schema 逐字节一致）与索引行为验证需要真实 PostgreSQL（或影子库），当前机器无 Docker，与 infra 容器验证同属登记待办。

## 模型要点

- 主键 UUIDv4 由数据库 `gen_random_uuid()` 生成；业务实体带 `created_at` / `updated_at` / `revision`（docs/03 §6）。
- 手机号与 UID 只存应用层加密密文；等值检索使用带密钥 HMAC（`login_identities.provider + identifier_hmac` 唯一）。
- 会话按设备独立，sessions.refresh_hash 保留初始摘要，当前头与消费历史在 session_refresh_tokens；所有摘要为全局唯一的 64 位小写十六进制值。每族对应一个稳定会话，轮换不改变设备/用户/会话 ID 或原始到期。
- 昵称不唯一（同名允许，身份由 users.id 区分）；`profiles` 与 `game_profiles` 一对一挂接用户。
- `game_profiles` 含 `visibility` 与 `uid_visibility` 两个独立开关，缺省 `PRIVATE`，对应冻结契约 ADR-0004 的双开关语义。
- `public_revision_id` 通过 `(user_id,public_revision_id)` 复合外键指向本人不可变公开快照，禁止跨账号引用。增量 `20261029170000_profile_publications` 仅回填空白系统默认资料；任意自定义旧资料保持未公开，异常旧指针导致整体回滚。新账号同样只自动公开系统默认资料，更新当前值不会更新快照。媒体与字典外键仍待后续接入。

## 已知待办

- 真实数据库上的迁移部署、重放与索引行为验证（需 Docker 或可用 PostgreSQL）。
- 内容、媒体、资料和招募等后续模型；在线角色变更授权与业务操作审计，以及拉黑后的招募/通知联动接入。管理员独立账号密码认证已由F07接入，见管理端说明。
- 迁移入口与 `pnpm check` 的最终接线（等待数据库可用后决定是否作为硬性门禁）。

## 同意记录追加入口

`@lumi/database` 导出 `appendConsentRecord(client, input)`，显式传入兼容 pg 的 query 客户端或事务；没有默认数据库连接。userId 使用正式 UUIDv4，documentType 为 USER_AGREEMENT/PRIVACY_POLICY，decision 必填 ACCEPTED/WITHDRAWN，没有默认同意。documentVersion 为 1–64 位 ASCII 版本标识：字母或数字开头，后续可用字母、数字、点、下划线与短横线；原样保留，不自动修剪成另一版本。

该入口只执行参数化 INSERT；每次接受、撤回与再次接受都会保留独立事件。UUID、记录时间与内部 event_sequence 均由数据库生成，调用者不能回填；事件序号用于时间戳相同时的写入排序，不承诺连续或代表并发事务提交顺序。返回冻结的约定字段，时间为 UTC；内部 BigInt 序号不直接放入 JSON 响应。

表不含 IP、设备、手机号、UID 或自由 JSON。userId 有 RESTRICT 外键，避免用户删除意外级联抹去记录；注销保留与清理策略需由后续流程明确。追加入口不提供更新/删除操作，但尚未配置数据库角色权限隔离，不能据此声称任意直连 SQL 都无法修改。

此函数是数据层能力。身份归属、当前已发布文档版本、用户主动操作、年龄流程、撤回的实际处理、幂等与注册事务均需由后续身份服务校验；不能把任意 ACCEPTED 历史记录当作当前授权。没有真实协议正文、政策版本种子、注册接口或自动授权。

## SQL 验证范围

PGlite 0.4.3 作为测试依赖，复用原锁文件中 Prisma 已带入的包版本；实测引擎为 PostgreSQL 17.5 WASM，只在内存运行测试，不替代正式 PostgreSQL 18，不进入 App/Web 运行时。12 项新测试实际执行 0_init 与增量 SQL，检查旧资料保留、字段默认值、CHECK、枚举、外键、历史顺序和事务回滚，并通过公共包入口写入；不是只检查迁移文件文本。

包内现为 95 项通过（迁移文件检查 1、同意记录 12、角色范围 14、关注/拉黑 16、会话 21、轮换 20、手机号身份 11）和 2 项需真实 PostgreSQL 的测试。PGlite 的迁移执行不覆盖 Prisma migrate deploy、pg 驱动网络、PostgreSQL 18 服务配置或并发事务部署验收；原有服务端测试在缺少 DATABASE_URL 时仍明确跳过，提供但不可达则失败。

规则与边界见 [ADR-0008](../../docs/adr/0008_协议与隐私政策同意记录.md)。PGlite 用法依据[官方文档](https://pglite.dev/docs/)。

## 角色范围的数据入口

四种定义为 BOARD_MODERATOR（BOARD 范围）、DATA_EDITOR、OPERATOR、SUPER_ADMIN（GLOBAL 范围）。作者身份由后续对象归属判断，不是可随意授予的角色；社区官方认证、昵称和游戏角色自报均不生成这些授权。

- `recordRoleGrant(client, input)`：显式传入 userId、roleCode、scope、板块（BOARD 必填、GLOBAL 不带板块）、grantedById 和 1–500 码点非空白 grantReason。只参数化新增记录；同一用户/角色/范围有有效记录时数据库拒绝重复。
- `recordRoleRevocation(client, input)`：传入 id、expectedRevision、revokedById 与 revokeReason，只撤销当前未撤销且修订匹配的记录，保留原授予依据，数据库记录撤销时间并增加 revision。不存在、已撤销或旧修订均返回 null，不覆盖首次撤销依据；调用方负责映射业务结果。
- `readActiveRoleGrants(client, input)`：userId 与范围必填，精确匹配 GLOBAL 或指定 BOARD，过滤已撤销、非 ACTIVE 或有 deleted_at 的用户，无跨请求缓存。返回冻结对象及数组；GLOBAL 角色不自动转换为 BOARD 行，操作策略应按需要分别读取并判断。

以上均为可信服务内部数据入口，不是可直接暴露给用户的管理 API。调用方仍须验证会话、操作者权限、对象范围、近期密码确认及写事务中的最新状态；仅提供 grantedById 不证明已获授权。资料管理员记录不包含手机号或“导出私人数据”许可，实际私有数据接口尚未实现。

角色、板块、被授权用户及授予/撤销人都有明确外键，删除采用 RESTRICT；完整账号清理、权限审计事件与数据库角色权限另行实现。SQL 表仍可能被拥有直连权限的人修改，不能称为完整防篡改审计系统。规则详见 [ADR-0009](../../docs/adr/0009_角色与授权范围数据基础.md)。

## 关注与拉黑

`followUser`、`unfollowUser`、`blockUser`、`unblockUser` 均接收显式 query 客户端与 `{ actorId, targetId }`，ID 必须是两个不同的 UUIDv4。返回布尔值表示主关系行是否新增/删除；重复请求返回 false，不自动重试或通知。用户对有方向、组合唯一、有真实用户外键，不允许 UPDATE 改写关系，只能取消后重新创建。

拉黑任一方向会在同一 SQL 语句中清除双方已有关注，此后双方都不能新建关注。解除仅删除本人方向；反向拉黑仍有效，解除双方后也不自动恢复旧关注。新增关注要求双方 ACTIVE 且未软删除；拉黑可针对已受限对象，当前账号是否可以操作仍须身份服务判断。

`readRelationshipState` 返回冻结的 following/followedBy/blocked/usersAvailable 内部状态，屏蔽被拉黑或不可用账号的有效关注。它不是公开 DTO，不返回拉黑方向或私人资料；blocked=false 不是评论、报名等操作许可，不能直接公开暴露内部状态或据此跳过其他鉴权。

新增关注/拉黑的触发器按 UUID 顺序锁定双方用户，并在 READ COMMITTED 下读取拉黑状态；其他隔离级别明确返回 RELATIONSHIP_ISOLATION_UNSUPPORTED，不能在旧快照中放行新关系。未使用 SECURITY DEFINER，也不自动改变调用者事务隔离级别。多用户对事务、死锁重试和真实并发仍需后续服务与 PostgreSQL 18 环境验证。

取消关注与解除拉黑是定向删除，不获取触发器中的用户锁，以免与拉黑清理形成反向锁序。批量业务事务须规划总体锁序；本次没有宣称无死锁或已通过并发压测。

同一事务内拉黑与自动取关可一同回滚。物理删用户使用 RESTRICT，关系清理由注销流程明确执行。本次不实现全量操作历史、计数、黑名单列表/分页、通知/outbox、评论/回复和招募权限撤销，也不修改本地演示页面。

规则与实现取舍见 [ADR-0010](../../docs/adr/0010_关注与拉黑关系数据基础.md)。

## 会话存储与撤销

`createStoredSession(client, { userId, deviceId, refreshHash, lifetimeSeconds })` 创建新的根会话/令牌族，要求 ACTIVE 且未软删除的账号。deviceId 必须为服务端签发的随机 UUIDv4 字符串，不接受设备名或硬件指纹；refreshHash 为已计算的 32 字节安全摘要的小写十六进制，本层只校验格式，不能证明摘要方案或原始令牌强度。lifetimeSeconds 必填整数 1–2,592,000，数据库语句时间生成 createdAt/expiresAt，最长 30 天，不接受外部 ID、族、时间或原始令牌字段。

返回冻结的 id/userId/deviceId/familyId/createdAt/expiresAt/revokedAt 内部元数据，不返回 refreshHash。`readUsableSession(client, { userId, sessionId })` 只返回该用户未撤销、未到期且账号可用的元数据，其他情况 null；这不是凭据验证，不能仅凭知道 UUID 获得授权，也不是面向公开资料的 DTO。

- `revokeStoredSession(client, { userId, sessionId })`：只撤销单个会话，返回变更条数 0/1。
- `revokeDeviceSessions(client, { userId, deviceId })`：撤销该用户该设备的所有未撤销行。
- `revokeSessionFamily(client, { userId, familyId })`：撤销该用户该族的所有未撤销行，供后续重放处理使用，当前未做重放检测。
- `revokeAllUserSessions(client, { userId })`：显式撤销该用户所有未撤销行；不能夹带设备字段以误认为仅撤销设备。

后三项返回非负变更条数，不影响其他用户；重复撤销返回 0，保留首次数据库撤销时间。到期行仍可显式撤销，不删除历史。身份/设备/族/摘要/创建和到期字段不能原地改写，撤销时间不能清空或覆盖；物理删除用户为 RESTRICT，后续注销清理须显式处理会话行。当前没有 DELETE 防篡改权限体系。

账号进入 RESTRICTED、DELETION_PENDING、DELETED 或设置 deleted_at 时，同一事务自动撤销旧会话，恢复 ACTIVE 不恢复它们。当前粗粒度 RESTRICTED 采取保守停用，尚未细分“仅禁言/禁互动/禁登录”的限制策略。迁移也会撤销既有不可用账号的会话；合法有效会话保留。不兼容设备标识、摘要或寿命须部署前人工核对，迁移不静默修补。

所有会话读写入口限定 READ COMMITTED。创建、撤销函数和账号变更按用户行后会话行的顺序协调；函数用 VOLATILE 以便内部查询取新快照。未使用 SECURITY DEFINER，不自动提升权限或改变事务隔离。多用户事务锁序、死锁重试、创建与撤销的真实并发还需 PostgreSQL 18 验证，当前只有单连接内存引擎行为证据。

必须传入可信服务的 query 客户端或事务；操作者、CSRF及近期密码复验、设备来源、凭据验证与账号策略由服务层负责，userId 不能直接信任请求体。未知数据库错误向可信调用方传播，不能将原始错误详情写入 HTTP 或日志。创建、主动撤销和状态联动均能随调用方事务回滚。

createStoredSession 只创建新根族，刷新由下节单独入口完成；新建时自动记录初始摘要。数据库不可用不回退本地状态，也没有在隔离验证码成功后自动调用它。存储与撤销的原始决策见 [ADR-0014](../../docs/adr/0014_会话存储与撤销数据基础.md)。

## 刷新轮换与重放撤销

`rotateStoredSession(client, { userId, sessionId, refreshHash, nextRefreshHash })` 为可信服务内部入口。两个摘要格式与创建规则相同且必须不同；服务端负责从实际凭据求得当前摘要并安全生成新凭据/摘要，不能信任请求体传入的摘要、userId 或下一凭据。此包不生成、返回或记录原始令牌。

- ROTATED：同一 SQL 事务消费当前摘要、追加唯一后继，返回冻结的 `{ status, session }`。会话、设备、用户和 family ID 全部不变，expiresAt 保持最初值，反复刷新也不延长原始最多 30 天。新的原始凭据必须在事务提交成功后才发送。
- REPLAY_DETECTED：该会话族内已消费摘要再次出现，原子撤销其稳定会话，当前摘要随之失效；返回 `{ status, session: null }`。调用者必须先提交这一安全变更，再在事务外映射为统一未认证响应，不能在事务内抛错导致撤销回滚。
- REJECTED：未知摘要、归属不匹配、账号不可用、已撤销或已到期，返回空元数据，不消费合法头或撤销无关会话。两种失败状态均是内部结果，不能直接向客户端解释摘要是否存在。

采用严格重放策略，无重试宽限：同一个旧摘要同时刷新时，后续使用被视为重放，会撤销先前轮换所在族；响应丢失后自动重试旧凭据也可能触发。未来客户端须串行刷新，服务端重试/幂等策略需另行审查，本项没有伪装成重试成功。

sessions.refresh_hash 是不可变初始摘要，不能再用它作为“当前刷新值”直接鉴权。session_refresh_tokens 保存所有摘要与前驱/消费时间，最多一个未消费头和一个初始根，前驱不能分叉或跨会话；摘要不能跨族复用。时间与身份/摘要不能改写，消费不能复活；历史 DELETE 被拒绝以保留重放依据，后续注销/保留期限清理必须建立受控流程，不可直接截断历史。

轮换按用户→会话→摘要的顺序持锁，限定 READ COMMITTED，使用调用者权限及 VOLATILE 函数。新摘要冲突、插入失败或调用方事务失败会整体回滚旧消费与新记录。当前 PGlite 验证是单连接行为，Promise.all 用例也只证明单连接排队语义，不代表真实 PostgreSQL 多连接竞争已通过。

增量迁移为兼容旧会话回填初始摘要并保留原创建时间，包括已撤销/到期记录；若旧数据把多条会话放进同一 family，唯一约束使整项迁移失败，须人工核对并设计重新认证，不能自动合并或猜测历史。

本项没有 HTTP 刷新/退出、JWT/access token、Cookie、原生安全存储或页面接入。规则与后续约定见 [ADR-0015](../../docs/adr/0015_刷新令牌轮换与重放撤销.md)。

## 手机号登录身份

storePhoneLoginIdentity(client, { userId, encryptedIdentifier, identifierHmac }) 固定写入内部 provider=sms_cn，拒绝手机号明文、外部 provider/时间及额外字段。密文和检索值由 API 的手机号保护器生成，环境须一致。仅 ACTIVE/未软删除用户可创建，写入限定 READ COMMITTED 并锁定用户；UUID 和时间来自数据库。

返回冻结的 id/userId/provider/createdAt，不含密文、HMAC 或手机号。findPhoneLoginIdentity(client, { identifierHmac }) 按固定 provider 和索引等值查找，未知返回 null；不按账号状态过滤，以免受限/注销账号误走重新注册。身份存在不证明持号，也不构成会话或公开注册状态接口，后续服务必须重新验证账号资格与验证码。

V1 选择每用户最多一条 sms_cn 身份；原有 provider+identifier_hmac 唯一约束阻止同一索引绑定第二个用户。手机号等值唯一性的前提是相同环境与稳定检索 key；本项不支持直接更换检索 key，重索引、双读去重与跨环境身份池均未实现。数据库不能凭长度/格式证明真实加密、HMAC 对应同一号码或持号事实，必须由可信服务生成并协调验证。

SQL CHECK 检查版本化规范密文、HMAC 和环境一致，原地更改归属、provider、密文、索引、ID 或创建时间会被拒绝。绑定随外层事务回滚，物理删除用户受 RESTRICT 限制。换号、重加密、注销清理、身份访问审计与 DELETE 权限隔离另行建立；不可据此宣称完整防篡改或账号注册已完成。

旧 sms_cn 数据不兼容时，事务化迁移整体回滚，不自动处理秘密材料；未来非手机号 provider 不套用手机号格式规则。11 项数据库测试使用格式占位材料验证 SQL 规则，实际 AES-GCM/HMAC 与 SQL 的联合验证在 API 测试中执行。详见 [ADR-0017](../../docs/adr/0017_手机号登录身份加密与检索.md)。


## S3-8-1 发布与采纳事实基础

迁移 `20261111160000_analytics_facts` 从新增的 `post_publications` 与 `question_resolution_events(action=ACCEPT)` 同事务捕获 `analytics_fact_events`。原业务事件 UUID 作为稳定 event_id，重复捕获不新增；SQL 验证源事件字段，拒绝伪造和修改/删除。字段只包含类型、对象 UUID、参与用户 UUID、源版本及业务发生时间，不收正文、邮箱、游戏 UID、IP、设备或客户端自报成功信息。现有 outbox 重试不重复创建事实。

`analytics_current_facts` 是当前有效状态投影，按实时公开帖子谓词、当前采纳版本、账号/评论状态、拉黑及排除表重算；历史事实留存不等于当前有效。`analytics_account_exclusions` 以 user_id 为唯一键，支持 TEST/BOT/ABUSE，采纳双方任一被标记均排除。本轮仅建立可信数据库配置基础，需运维明确标记，不猜测账号类别，不开放用户自标记接口；未配置的账号不能被宣称已经人工核定。

可信服务可调用 `readCurrentFactCounts(db, fromDay, toDay)`，日期为严格 YYYY-MM-DD、两端包含，返回 kind/businessDay/eventCount/actorCount。businessDay 以 Asia/Shanghai 计算，输出不含用户标识。日独立用户数不能相加充当周独立用户数，发布量也不等于有效帮助人数。采集从本迁移开始，不回填历史开发数据，首日及历史期间并非完整覆盖。指标面板、客户端交互、跨事件周去重和分析数据保留流程另行交付。无公网事件写入或查询端点。

公开可见性谓词以SQL视图固化在本轮迁移中；后续公开权限规则变化时需以增量迁移同步视图并回归验证，不会自动跟随 TypeScript 常量更新。


## S3-8-2 客户端交互事件

迁移20261112090000_client_interactions新增analytics_client_events，以(actor_id,event_id)唯一，字段固定为访问者UUID、事件UUID、FEED_VIEWED/POST_VIEWED、可选post_id、内部RECORDED/EXCLUDED和服务端occurred_at；拒绝更新/删除。无任意JSON payload、URL、查询词、正文、邮箱或设备字段。客户端自报事件不进入analytics_fact_events，不作为真实发布/采纳证明。

analytics_current_client_events只投影RECORDED且当前访问者有效、无排除标记的记录；详情事件还核对analytics_eligible_posts、作者排除与双向拉黑。EXCLUDED事件不会在解除标记后恢复计入。业务日以Asia/Shanghai计算；本轮仅建立私有写入与内部当前投影，不提供正式UV/PV/转化率看板或匿名关联。此前S3-8-1“无事件写入端点”为当时边界，以本项登录私有写入为最新实现；服务端事实仍禁止客户端伪报。

## S3-8-3 有帮助标记事实

迁移20261113090000_analytics_helpful_facts在helpful_votes添加event_id/marked_at。新反馈的源UUID与发生时间由数据库INSERT触发器生成，旧行两者保持NULL，不回填或伪造历史时间。源身份/时间字段禁止修改和删除，inactive反馈禁止恢复active；现有隐藏、撤回、停用、拉黑和重发布失效仍正常更新active/version。

真实GUIDE/ANSWER反馈插入时同事务捕获analytics_fact_events(kind=HELPFUL_MARKED)，复用源UUID，固定source_version=1、actor_id=反馈者、related_user_id=目标作者，ANSWER带comment_id，GUIDE以post_id定位。SQL校验源对象、作者、类型、时间与初始版本，事实不可改删；业务回滚连同事实回滚，重试不会新增。无额外API或客户端上报入口，也不暴露事件中的账号标识。

analytics_current_facts扩充有帮助分支，核对当前公开帖子、active反馈、参与账号、目标/帖子作者排除、反馈者与两位作者的双向拉黑；答案还须公开且父/根评论与作者有效。业务触发器已失效的反馈在内容/账号/关系恢复后仍不复活；排除表仅动态影响分析资格，解除排除可能恢复当前资格，不改业务按钮或反馈计数。父/根评论暂时不可见时分析过滤，恢复且反馈自身仍active时可重新计入。既有发布与采纳分支保持原语义。

readCurrentFactCounts新增HELPFUL_MARKED类型，按上海日输出事件量和独立反馈者数。GUIDE和ANSWER事件可通过内部原始事实的comment_id是否为空区分；当前聚合将两者合并，不能直接当作PRD§11核心周指标（该指标的有帮助部分限攻略/阵容，答案反馈不自动纳入）。本轮不实现周聚合、跨事件去重、阵容反馈、招募来源或看板；旧数据和首日覆盖不完整。

## S5-1 玩法规则集工程边界

`20261116220000_gameplay_rulesets` 新增玩法锁与规则发布快照，不初始化任何真实玩法。`publishGameplayRuleset` 是内部存储入口：调用方须先授权操作者、核实 HTTPS 来源和检查时间，并由不同人员复核；填写证据字段不代表系统已经核实游戏规则。本轮没有后台发布接口。

共享契约 `gameplay-rulesets.ts` 严格限定 schemaVersion=1，显式保存玩法标识、游戏版本（未知必须 null）、有稳定 key 的槽位、每个槽位允许的资料 UUID/形态 UUID 组合、按资料计算的重复上限，以及经核实的整数范围或枚举养成字段。空规则、重复 key、额外属性、未允许角色/形态或养成值均拒绝；无默认人数、职业或养成属性。64 槽位等上限是工程容量限制，不是游戏规则。

发布事务按玩法锁串行处理 `expectedVersion`，初版要求0；SQL触发器再次检查连续版本、基础 JSON 结构和证据。完整深层 schema 通过内部入口与读取解码器检查，数据库管理权限不属于该入口的信任边界。发布快照和玩法锁禁止更新、删除；新版通过新增版本保存，旧ID始终读取原快照。最新发布版本是当前规则，不提供自动迁移旧阵容。

`validateCurrentRulesetSlots` 必须与后续阵容写入处于同一 READ COMMITTED 事务，锁保持到提交；无规则报 RULESET_UNAVAILABLE，旧规则报 RULESET_HISTORICAL。槽位验证仅证明匹配规则 schema，后续阵容服务仍须核对资料公开修订、形态归属、内容审核和权限。本轮无阵容表/修订发布、编辑器、游戏种子或线上迁移；未取得真实核实规则时结构化编辑仍不可用，AC-06与S5整体未验收。

## S4-1 资料身份、来源与不可变导入修订

新增迁移20261113130000_catalog_storage及catalog-storage.ts。catalog_entries使用随机UUID，以(BWIKI,source_page_id)唯一绑定来源页面；catalog_aliases保留现有fire/leaf/jelly/capy/shark及wiki-页面ID链接，同条资料共享UUID。名称留在修订中，不作为稳定主键；来源页面、身份和已分配别名不能改写或重指向。

importWikiCatalog(db,snapshot)供可信内部服务调用，严格校验本地WikiCatalog v1快照及字段白名单：BWIKI来源/素材HTTPS域与路径、页ID与链接别名归属、修订号、UTC时间、素材哈希路径、重复记录与JSON大小/深度。保留原字段的null和缺失，数值不补0，技能、原图/缩略图的来源与哈希、进化图链原样保存；不访问外网，也不把图片文件名推断成已确认的进化/形态关系。未提供适用游戏版本时保持未知。当前原文件已含252条（2026-11-12检查快照），旧进度中的231条是当时数量，以实际导入回执为准。

catalog_imports保存完整不可变快照、canonical SHA-256、目录来源与修订、检查时间；catalog_revisions保存递增内部修订号、源页面修订、源更新时间/URL、内容哈希、逐条原始payload和批次外键。所有候选仅IMPORTED，无审核通过或公开指针，未经人工复核不称为官方已核实资料。SQL触发器保护不可变身份/别名/批次/修订，并校验修订载荷确实属于对应批次与页面，版本不能跳号或回退。

导入在一个事务中持固定来源级advisory lock，包含首次建库并发；内部按来源页面排序锁定。完全相同的批次重复返回原importId且零新增；新检查时间只新增批次证据，条目内容未变不增加其修订。源修订或内容改变才追加，旧版本保留。拒绝新批次的旧检查时间、较低目录修订或页面修订；已导入旧批次的原样重放仅确认旧回执，不回退当前修订。任一条失败整批回滚。缺席条目不自动删除或认定下架，仅保留快照明确的retired字段。

readCatalogEntry(db,UUID或别名,可选内部修订号)仅为内部读接口，返回IMPORTED、来源与payload，找不到返回null。返回checkedAt是该条不可变修订首次导入时的来源检查时间；后续未改内容的检查仍在新批次完整快照里，不把旧修订时间冒充最新同步时间。暂无公网读写端点、人工编辑/纠错/复核发布、搜索注册或前端数据源切换，原图鉴继续使用既有完整JSON。

本地导入（Node.js 24）：先正常关闭项目API，执行`pnpm --filter @lumi/api build`，再在根目录运行`pnpm catalog:import`。命令只读取既有快照与apps/api/.env，限development/test的PGlite且数据目录须位于apps/api/.local，取得数据库独占锁后先自动离线备份，再打开并迁移/导入，最后关闭释放锁；API仍运行会安全失败，不强制停止。备份完成立即输出BACKUP_COMPLETE回执，成功导入再输出含备份路径、sourceCheckedAt、importId及新增数量的IMPORTED回执。该CLI不连接真实PostgreSQL或同步外网；正式环境入口与人工审核需后续独立交付。

## S4-3 资料手工编辑提交

catalog_edit_submissions保存不可变的条目、连续手工version、来源base_revision_no复合外键、后台操作者、显式字段payload、修改说明、证据URL、管理员作用域幂等键/请求哈希和服务端时间。手工版本与来源导入版本分别编号。SQL守卫锁条目校验连续版本及当前来源，拒绝改删；源批次/catalog_revisions不变。后台服务重验权限、预期版本、来源与速率，同事务保存成功审计。

旧提交不被新提交覆盖，PENDING_REVIEW/SUPERSEDED是根据当前最大手工版本实时投影，baseIsCurrent比较当前来源版本；本轮没有复核结论或公开指针。新提交不会自动把任何资料变成已核实。未来复核应基于明确提交版本和独立权限，不直接改写这些历史快照。旧键永久返回其原记录，记录可已被后续提交替代或基于旧来源。
