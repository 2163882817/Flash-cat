# @lumi/contracts

已实现 V1 通用接口类型、内容状态、资料隐私、媒体上传与写请求完整性契约及运行时解码器，公共入口为 `@lumi/contracts`，不依赖浏览器或第三方校验库。通用格式见 [ADR-0002](../../docs/adr/0002_V1通用接口契约.md)，内容双状态见 [ADR-0003](../../docs/adr/0003_内容生命周期与版本适用性契约.md)，公开与私人资料见 [ADR-0004](../../docs/adr/0004_公开与私人资料契约.md)，上传对象、幂等键与修订冲突见 [ADR-0005](../../docs/adr/0005_上传对象幂等键与修订冲突契约.md)。完整业务 DTO、其他领域状态机和 OpenAPI 生成仍待后续实现。

## 公共能力

- `decodeObjectId`：校验 UUIDv4 并输出小写品牌类型 `ObjectId`；不接受演示 slug 或手机号。
- `decodeUtcTimestamp`：校验真实日期及 UTC Z 表示，保留秒至微秒精度，返回 `UtcTimestamp`。
- `decodeRequestId`：校验独立的追踪编号。
- `decodePageRequest`：默认 20、最大 50 条，解析 limit 和可选不透明 cursor。
- `decodeCursorPage`：校验 items、nextCursor、hasMore 的一致性，并逐项调用业务解码器。
- `decodeApiSuccess`、`decodeApiError`：校验成功/错误外壳并投影已定义字段。
- `API_ERROR_STATUS`：首轮公共错误码及其 HTTP 状态映射。
- `decodeContentState`：分别校验必填的 status 和 versionApplicability，拒绝两类枚举混用。
- `canTransitionContent`、`transitionContentState`：校验规格中的八种内容操作；只检查状态图，不判断用户权限。
- `changeVersionApplicability`：显式替换版本适用性，保留原发布状态，不自动批准或恢复内容。
- `decodeNickname`、`decodeBio`、`decodeGameUid`：按 Unicode 码点校验长度，UID 保留字符串原文和前导零。
- `decodePrivateProfile`：本人读取的已通过/待审资料与私有角色字段，不包含账号凭据。
- `toPublicProfile`：从服务端权威模型投影最后通过的资料，完全不读取待审版本；角色与 UID 独立默认私有，两开关均公开才输出 publicUid。
- `decodePublicProfile`：校验公开响应，丢弃未知字段，不从私有 uid 回填 publicUid；自报角色始终 UNVERIFIED。
- `decodeMediaUploadIntent`：校验 HTTPS 授权地址、隔离区相对对象键、用途、10 MB 上限与 UTC 有效期；签名与配额由服务端负责。
- `decodeMediaObject`：按白名单解码媒体状态与实际类型、大小、解码尺寸；READY 必须字段齐全，宽高成对且像素总量 ≤40 MP，不暴露存储路径。
- `canTransitionMedia`、`transitionMediaStatus`：五种媒体状态、六种显式操作；READY/REJECTED 为终态，`canReferenceMedia` 仅放行 READY。
- `decodeIdempotencyKey`、`decodeIdempotencyRecord`、`idempotencyReplay`：幂等键、请求体哈希与记录校验；同键同体返回重放，同键异体返回 409 幂等冲突（IDEMPOTENCY_BODY_CONFLICT）。
- `decodeRevision`、`formatIfMatch`、`decodeIfMatch`、`assertRevisionMatches`：强 ETag 修订预检与 REVISION_CONFLICT 冲突检测；弱校验器与 `*` 一律拒绝。

无效值抛出带字段名的 `ContractValidationError`，不将输入值写入异常提示。解码器不读写存储、不生成 ID/游标，也不进行时区转换、鉴权或网络请求。

资料投影不是授权或审核证明；服务端须确认当前版本与可见性后，在发送前投影。接收端丢弃字段无法补救已经发生的传输泄漏。真实资料修改、审核、媒体和缓存撤销仍待接入，现有演示资料编辑不受影响。

## 组合使用

```ts
import { decodeApiSuccess, decodeCursorPage, decodeObjectId } from '@lumi/contracts';

const result = decodeApiSuccess(payload, value => decodeCursorPage(value, decodeObjectId));
// result.data.items 为 ObjectId[]；游标三字段均位于 result.data 内。
```

真实列表应提供对应业务对象的解码器，不能只用类型断言信任响应。API 请求包已经复用同一外壳规则，并保留其 HTTP 状态、取消与超时语义；本地演示模型不使用这套正式 ID 校验。

## 验证

根目录执行 `pnpm --filter @lumi/contracts test`、`pnpm --filter @lumi/contracts typecheck`，或执行包含全部已实现模块的 `pnpm check`。

本包有 67 项测试，覆盖通用契约、双状态分离与流转、资料隐私边界，以及上传授权、媒体状态、幂等键与修订冲突；API 请求包另有跨包集成测试。
