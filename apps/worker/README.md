# 提问发布 worker（S2-4）

当前仅开发／测试环境装配，尚未接入生产 Redis 或 BullMQ。发布 outbox 消费者的效果为持久的 `job_runs` 消费回执，不能将 DONE 理解为通知已发送。搜索索引由独立调度器处理，默认关闭；配置、初始化和重建方式见下方 S4-15。

管理员批准事务同时写入审核事件、审计、PUBLISHED、媒体 READY、发布事实及 outbox。失败整体回滚。`post_publications(post_id,review_version)` 是稳定发布幂等标识，不随24小时提交键过期。隐藏后恢复重审批准形成新审核版本、新发布事件。

`publishApproved` 每轮扫描最多20条历史已批准待发布记录，在作者→帖子／案件锁下重验并补发布。数据库 `FOR UPDATE SKIP LOCKED` 领取已提交事件，每次最多20条，消费时重新检查作者／帖子／审核版本；失效事件 SKIPPED，不产生回执以外的效果。`job_runs.event_id` 去重，回执与事件完成同事务，失败回滚；只记录固定错误码并指数退避2—256秒，重启后继续处理持久事件，不保存正文或凭据。

本地 PGlite 由 API 持有唯一生命周期锁，API内运行同一worker，每2秒一轮。关闭先停止worker、等待事务完成再关闭数据库，避免第二进程打开同一数据目录。

开发 PostgreSQL：先迁移数据库并 `pnpm --filter @lumi/api build`，然后 `pnpm dev:worker`；独立入口读取API配置、只允许开发／测试 PostgreSQL。API与独立worker可共存，依赖数据库锁和唯一键去重。生产入口明确拒绝启动；生产BullMQ投递adapter和真实PostgreSQL多连接竞争验收尚未接入。

已接入的公开API和索引投影每次通过共享SQL根核验账号、帖子、审核版本和媒体状态，不凭outbox、READY、回执或历史发布事实授予访问。Web SSR和正式分发验收另按当前开发进度记录。


S2-8后发布幂等标识和事件为post_id＋revision_no＋review_version，独立案件版本不再跨修订碰撞；消费核验published_revision。最新修订待审／驳回时，已批准的旧公开事件仍可消费；切换到新版后旧事件跳过。隐藏清指针，恢复待审不自动发布旧版。


S3-8-1：发布/采纳分析事实由各自源业务记录的数据库触发器在同一事务捕获，不增加新的后台轮询或外部投递。发布恢复和 outbox 至少一次重试继续使用稳定源事件 UUID，事实唯一键不会因重复消费增加记录。统计读取 analytics_current_facts 当前投影，不能把历史 outbox、job_runs 或 analytics_fact_events 行数直接当作当前有效量；测试/机器人/确认刷量标记与当前状态在查询时重验。


## S4-15 搜索索引同步

`search_index_objects`是业务事务中的合并队列，仅存对象标识、单调代次、租约与远程任务引用，不存正文/凭据。帖子状态/当前发布、审核、发布事实、绑定媒体、作者停用注销，以及资料发布指针/别名变化触发入队；未绑定帖子媒体不入队。初始迁移为既有帖子和资料建立待同步身份。

显式配置`SEARCH_INDEXING_ENABLED=true`及独立的`SEARCH_WRITE_API_KEY`后才运行索引器；默认关闭。API内为PGlite复用唯一数据库生命周期，独立入口仅支持开发/测试PostgreSQL。公开读钥仍是`SEARCH_API_KEY`；写钥需要文档增删、task读取权限，初始化另需索引/设置权限，不向客户端传递。启用前先初始化专用generation-v2索引，不能把主键为id的旧索引直接当新索引用。

`pnpm search:index:init`创建/校验专用索引的documentId主键，配置公开搜索字段与id/generation过滤字段，并等待初始化任务成功。不会读取业务数据库。`pnpm search:index:rebuild`为所有已知对象及墓碑增加代次、重新入队；不是立即写入成功的承诺。PGlite重建必须先正常停止API，CLI在持有唯一锁且打开数据库前离线备份；随后重新启动。开发PG需已部署迁移，重建建议在维护窗口执行。命令仅支持开发/测试，异常退出不打印凭据或远程原始错误。

每次领取30秒租约，公开投影由共享可见性SQL与队列代次在同一查询快照中读取。远程I/O发生在DB事务外；Meilisearch任务编号、代次、阶段和sink身份持久化，重启后继续轮询。仅任务成功后才推进应用代次；失败用统一错误码及退避重试，不存远程正文。每分钟reconcile修复索引丢失和迟到旧任务。

文档主键为kind_UUID_generation，公开稳定id与revision另列。旧代写入不能覆盖新代文档，正常整理只删除generation < 当前代，隐藏只删除generation <= 当前代，过期删除也不会擦除新代。API候选同时比较当前发布版本与代次，拒绝迟到旧文档；真正的Meili适配要求代次，旧协议缺字段会回退基础搜索。旧sink任务UID不能跨服务端点/索引名恢复。相同端点重置实例须按初始化/重建流程操作，不把数字taskUID当作永久实例身份。

外部请求可能已被接受后网络断开，因此远程投递是可重放、最终收敛；不能声称exactly-once或瞬时物理清除。前台读取的数据库核验始终阻止旧代/隐藏内容泄露。测试与真实联调结果见`artifacts/qa/search-indexer/`；仅隔离数据可用于自动联调。

## S4-16 同义词与索引积压指标

可选服务端配置 `SEARCH_SYNONYMS_JSON` 为词到字符串数组的 JSON 字典。仅执行 `pnpm search:index:init` 时向帖子、资料两个索引应用，并等待设置任务成功；普通启动不覆盖远端设置。未配置保留已有词表，显式 `{}` 清空。最多32KiB、100个词、每词20个同义词、每词80个字符；拒绝空词、首尾空白和控制字符。没有默认游戏词表，词义须由资料维护者确认；基础数据库搜索不扩展同义词。设置采用 [Meilisearch settings API](https://www.meilisearch.com/docs/reference/api/settings)。

应用新迁移后，开启的索引器启动及约每分钟输出一条 `component=search-indexer,outcome=metrics` JSON。按 posts/catalog 分列 tracked、pending（代次未追平）、retrying（当前错误）、remote_pending（持久远端任务）、leased（有效租约）、oldest_pending_seconds（最早尚未完成变更的等待秒数）。这些计数可重叠；正常每分钟整理不算业务积压，但它的远端任务和失败仍计入对应列。status 超60秒为 delayed，超600秒为 backlog，其他有失败为 retrying，否则 ok。它衡量数据库队列等待，不代表查询P95或远端物理清除耗时。

新事件、隐藏、失败重试及重建保留未完成队列的最早时间；确认当前代同步成功后清空。迁移前存量积压没有历史入队时间，从部署新迁移时开始计量。仅输出聚合数据，不输出对象ID、正文或密钥。指标采集失败由既有固定 retry-pending 日志报告，不伪装成健康。

开发 PostgreSQL 可执行 `pnpm search:index:status` 即时读取同样指标，不需索引写钥，也不会入队或修改设置。PGlite 必须查看 API 内索引器日志，status 命令拒绝打开其目录。索引器关闭时无周期指标，不能把没有日志理解成健康；`ok` 仅表示当前队列未发现上述异常，不证明索引器开启或远端服务可用。当前未接告警接收人；S4-19已在统一搜索接入前台延迟提示，见下。

本地已有API需正常关闭、备份后再部署迁移和重启；本轮不自动升级真实业务数据库。测试与验证见 `artifacts/qa/search-monitor/`。

## S4-18 搜索筛选字段设置

初始化现在同时配置 `version`、`gameplay` 为可过滤字段。投影已有这两个字段，本轮无需数据库迁移或改变documentId协议。已有专用索引须在开发环境重新执行 `pnpm search:index:init` 并确认设置任务成功，才可使用全文筛选；该操作按S4-16规则保留未显式配置的远端同义词。普通启动不修改索引设置，本轮不自动执行初始化。

未更新设置的索引可能拒绝过滤请求：首页会沿用统一搜索降级为基础匹配并保留版本/玩法；索引续页失败仍返回409，需重新读取首页，不混入基础结果。初始化不等于索引已同步、写入器已开启或生产已上线，实际证据见 `artifacts/qa/search-filters/`。

## S4-19 前台搜索更新延迟提示

统一搜索成功使用全文候选时，API直接按当前posts/catalog分类检查持久队列；存在generation>applied_generation且pending_since早于数据库当前时间60秒的任务，即返回indexDelayed:true。与监控的delayed阈值一致，不依赖日志采样或向浏览器公开队列细节。此分类级提示不表示该关键词或筛选一定漏结果，也不改变数据库公开性核验、分页和故障降级。没有积压时省略标记，刷新或下一页会重新查询；基础模式不读取队列状态。

仍需部署S4-16迁移；本项没有新迁移、不自动启用索引写入器或连接真实业务索引。只接页面说明，不包含告警投递。隔离测试与实际验收边界见 `artifacts/qa/search-delay/` 和 `docs/07_开发进度与验收.md`。
