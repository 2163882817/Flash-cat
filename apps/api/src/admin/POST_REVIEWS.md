# S2-3 提问审核案件与待审队列

仅在development/test装配。复用独立后台账号密码、Cookie、Origin/CSRF和实时角色，只有全局OPERATOR／SUPER_ADMIN可审核尚无板块归属的提问。

- GET `/api/admin/v1/post-reviews?state=PENDING_REVIEW`：四状态筛选、20项分页、最近10次处理记录；签名游标限定筛选及管理员。
- POST `/:caseId/approve|reject|hide|restore`：body为`{expectedVersion,reason}`。所有处理均要求1—500码点理由，理由允许换行，CRLF归一；版本或状态冲突409，技术不合格配图不能批准。
- GET `/:caseId/image`：后台专用安全WebP预览，private/no-store，不返回源图或存储路径。

以上新接口均需X-Expected-Admin，事务内与实际管理员登录名比较，防止共享Cookie变化后误操作；该字段不是权限来源。原资料审核接口行为保持原契约。

S2-4起人工批准同事务得到案件APPROVED、帖子PUBLISHED、配图READY和发布事件；驳回REJECTED，作者可看理由与私有图。隐藏HIDDEN，作者原详情／图片拒读；恢复回待审，必须重新审核。审核服务不依赖原本机演示帖子。

新增迁移`20261104110000_post_review_cases`自动为新提问建立首版案件，并回填已有待审。案件固定对象／修订、乐观版本、只追加处理事件、状态与理由链，以及后台审计共同参与提交；缺事件或审计失败整体回滚。S2-4已接入发布事实与本地outbox消费；公开读取和生产存储按后续小项实现。详见[ADR-0020](../../../../docs/adr/0020_提问审核案件与发布边界.md)。
