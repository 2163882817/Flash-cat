# 提问单图私有上传（S2-2）

仅development/test入口启用，使用已有身份数据库的私有bytea开发存储，不使用静态目录或公开对象URL。生产对象存储尚未接入。

接口前缀`/api/v1/question-images`：POST申请授权，PUT `/:id/bytes`上传原件，POST `/:id/complete`校验，GET `/:id`查本人状态，GET `/:id/preview`读本人安全衍生图。所有请求都需要当前有效本人会话和X-Expected-Account；写入还需Origin/CSRF，原件上传需10分钟有效的X-Upload-Token。

仅接收静态JPEG/PNG/WebP，10MiB、40MP上限。真实解码在有截止时间的子进程中，检查实际类型、动图及像素，清除元数据并生成WebP展示／缩略图；成功后清原件。技术通过保持PROCESSING待内容审核，REJECTED不可用，FAILED原件隔离可重试。没有READY或自动放行。

未引用对象24小时后不可读／引用，每分钟批量清理。每账号开发额度每小时10次授权、20个未引用对象。已绑定图与不可变提问首版关联，禁止更换或删除；隐藏帖子及失效账号不能再通过原媒体地址读取。

实现决策和生产边界见[ADR-0019](../../../../docs/adr/0019_单图私有上传与技术校验.md)。构建脚本将image-worker.mjs复制到dist/media；必须保留此文件及sharp原生依赖。
