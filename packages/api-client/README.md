# @lumi/api-client

已实现独立的 JSON HTTP 请求基础适配器，公共入口为 `@lumi/api-client`。通用成功/错误外壳和追踪编号直接复用 `@lumi/contracts` 的 V1 校验。包以 TypeScript 源码导出，供 workspace 构建工具消费；已用本项目 Node.js 24.14.0 直接加载源码验证。共享包已提供首轮资料 DTO；完整业务 DTO、具体业务 SDK、OpenAPI 生成、会话刷新和真实 API 服务尚未实现。

## 请求方式

显式创建 `createApiClient({ baseUrl })`，`baseUrl` 包含服务 origin 与 API 前缀，例如 `https://community.example/api/v1`。示例域名仅说明格式，不是已部署服务。客户端的 `mode` 固定为 `api`，没有默认服务地址或本地演示回退。

请求使用前缀内路径，如 `/posts`，查询项通过 `query` 传入；正文通过 `body` 以 JSON 发送。默认 `GET` 不接受正文。支持 `GET`、`POST`、`PUT`、`PATCH`、`DELETE`。

每次请求必须提供 `decode(data: unknown)` 校验实际业务数据；解码失败归为响应错误，不使用泛型断言冒充运行时校验。普通成功响应必须包含 `data` 和非空 `requestId`；204 空响应将 `undefined` 交给解码器，追踪编号可来自 `X-Request-Id`。

返回 `{ data, requestId, status }`，保留 HTTP 202 和待审业务数据等原始语义，不把接受请求自动转成已发布。

```ts
import { createApiClient } from '@lumi/api-client';

const api = createApiClient({ baseUrl: 'https://community.example/api/v1' });
const result = await api.request('/posts/example-id', {
  decode(value) {
    if (!value || typeof value !== 'object' || !('id' in value) || typeof value.id !== 'string') {
      throw new Error('Invalid post response');
    }
    return { id: value.id };
  },
});
```

上述示例未接入现有页面，真实业务接入时由共享契约中的解码器替换示例校验。

## 失败、取消和请求约束

- 抛出统一的 `ApiClientError`，分类为 `configuration`、`http`、`network`、`timeout`、`aborted`、`invalid-response`。
- HTTP 错误保留状态、业务 `code`、追踪编号及未知类型的 `details`。错误提示使用本地通用说明；不会直接展示任意 HTML、服务端堆栈或底层网络异常。业务字段详情仍需调用方按契约校验。
- 默认 10 秒超时，可在创建客户端或单次请求时设置 `timeoutMs`。时限覆盖响应读取；外部 `signal` 可取消，结束后清理监听器和定时器，取消后的迟到响应不交给业务解码器。
- 不自动重试、不自动刷新登录态。写请求可通过 `headers` 透传 `Idempotency-Key`、`If-Match`；客户端超时不证明服务端未执行，写入重试应沿用原幂等键。服务端幂等、权限与修订校验仍由后续服务实现。
- 请求限定在配置的 origin 和路径前缀内；拒绝外部路径、目录穿越和路径内混杂的查询/片段。查询项使用 URL 参数编码。
- 默认 `credentials: same-origin`、`cache: no-store`、`redirect: error`。跨源 Cookie 等能力必须通过配置明确选择；当前未加入自动凭据读取或认证头注入。

## 验证

在根目录运行 `pnpm --filter @lumi/api-client test`、`pnpm --filter @lumi/api-client typecheck`，或运行包含本包及客户端的 `pnpm check`。

43 项测试通过公共包入口验证查询编码、JSON/幂等头、202/204、业务解码、八类 HTTP 状态、错误页、异常协议、网络失败、超时、取消、迟到响应、请求清理与非法路径/配置，以及共享分页、ID、时间、错误、内容双状态和资料隐私契约的跨包兼容。资料测试区分服务端发送前投影与接收端白名单解码，后者无法撤销线上字段泄漏。另有本机原生 fetch 回环验证，记录见工程进度；不等同真实业务 API 接入验收。
