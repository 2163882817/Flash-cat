# infra：本地开发基础设施

本目录提供 S0 第 6 项要求的本地 PostgreSQL、Redis 与 S3 兼容存储测试环境，以及环境变量示例和基础预检命令。依据 [docs/03](../docs/03_开发技术文档.md) §2.1/§3/§12/§15.1 与 [docs/05](../docs/05_功能开发顺序.md) §3；**Meilisearch 在 S4 正式接入，此处不部署**。

## 组成

| 文件 | 作用 |
| --- | --- |
| `docker-compose.yml` | postgres / redis / minio / minio-init 四个服务；端口绑定 127.0.0.1；健康检查齐备 |
| `.env.example` | 全部变量及说明；复制为 `.env` 后按需修改（`.env` 已被 .gitignore 忽略） |
| `postgres-init/01-databases.sql` | 首次建卷时额外创建集成测试库 `lumi_test`，实现应用/测试库级隔离 |

## 启动与停止（需要 Docker 环境）

```powershell
Copy-Item infra/.env.example infra/.env   # 首次；两个工作树各自复制并修改隔离项
docker compose -f infra/docker-compose.yml up -d --wait   # --wait 等待健康检查通过
docker compose -f infra/docker-compose.yml logs minio-init # 确认建桶任务成功
docker compose -f infra/docker-compose.yml down           # 停止；加 -v 连同数据卷删除
```

PostgreSQL 18 稳定系列为候选基线（docs/03 §2.1）；MinIO 镜像标签需在首次可用的 Docker 环境核对官方社区版本后固定为具体 RELEASE（当前 `.env.example` 中 MinIO 暂以 `latest` 占位，属已知待办）。

## 双工作树隔离（docs/05 §3 完成条件）

每个工作树各自复制 `.env`，至少修改以下四类取值，配合 `COMPOSE_PROJECT_NAME` 不同的容器/卷/网络前缀实现互不干扰：

1. **端口**：如第二个工作树使用 55432 / 56379 / 59000 / 59001。
2. **数据库**：独立实例 + 独立卷；同一实例内的应用/测试隔离使用 `lumi_dev` 与 `lumi_test` 两个库。
3. **缓存前缀**：`REDIS_KEY_PREFIX`（应用自 S1 起按前缀隔离 key）。
4. **桶路径**：`S3_MEDIA_BUCKET` 不同的桶名。

测试账号由应用层数据管理（S1 起），不在本目录范围。

## 预检命令

`pnpm infra:status` 运行 [scripts/check-infra.mjs](../scripts/check-infra.mjs)：校验 compose 结构、必需变量、端口有效性与引用一致性；创建 `.env` 且存在 Docker CLI 时追加 `docker compose config --quiet` 校验。缺少 `.env` 或 Docker 时相应项明确跳过，不做虚假通过。

## 当前验证状态（如实登记）

- 本机（Windows，2026-10-28）未安装 Docker/Podman，也无原生 postgres/redis/minio 工具；5432/6379/9000/9001 端口空闲。
- 已验证：文本级预检通过、负向样例被正确拒绝（见 `artifacts/qa/s0-6-1-*`）。
- 未验证（需容器环境）：`docker compose config`、真实起停、健康检查、建桶任务、PostgreSQL 18 挂载路径与镜像标签。首次容器环境按上方命令执行并回填结果。

本目录不接入 `pnpm check`：S0 阶段服务并非必跑项；S1 接入真实身份与数据库时，再将依赖服务的检查纳入流水线。
