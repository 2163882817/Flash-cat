# 闪耀吧噜咪玩家社区设计文档

已生成三份可衔接开发的 V1.0 文档，日期为 2026年10月27日。

1. [产品需求文档](docs/01_产品需求文档_PRD.md)：游戏与玩家场景依据、定位、用户任务、首版范围、指标和上线验收。
2. [功能规格文档](docs/02_功能规格文档.md)：页面结构、模块字段、状态流转、交互规则、权限和验收场景。
3. [开发技术文档](docs/03_开发技术文档.md)：Web 与手机应用方案、系统架构、数据模型、接口、安全、部署和开发计划。

建议按上述顺序阅读。三份文件通过 REQ-01 至 REQ-16 对齐；P0 为首版，P1 为后续迭代。当前仅交付设计文档，未开始软件实现。

默认建设独立玩家社区，工作名为“噜咪营地”；不以官方授权、游戏账号互通或游戏数据接口为前提。首版重点为攻略问答、噜咪资料、阵容分享和轻量招募，预留家园作品、活动及消息能力。

Markdown 可直接在编辑器中查看和修改，便于版本管理。文档中的界面、数据、性能和排期均为设计方案或目标；来源与证据边界见需求文档，实施前待确认事项见各文档末尾。

## 前端视觉探索

当前选定第三轮融合稿：A 的社区布局，搭配 C 的官网原画及浅紫配色，继续直接使用真实游戏素材。所有轮次均只交付静态设计图，不包含前端实现。

- [当前融合设计图](designs/round-03/selected-design-board.png)
- [Web 单图](designs/round-03/selected-web.png) · [手机版单图](designs/round-03/selected-mobile.png)
- [选定视觉规则](DESIGN.md)

第二轮候选保留供比较：

- [第二轮三款设计对比](designs/round-02/style-explorer.html)
- [第二轮设计说明与素材来源](designs/round-02/设计说明与素材来源.md)
- [A 田野营地](designs/round-02/A-design-board.png)、[B 图鉴研究所](designs/round-02/B-design-board.png)、[C 冒险同好会](designs/round-02/C-design-board.png)
- [本轮真实宠物素材核对板](designs/round-02/original-pets-proof.png)

第一轮保留作历史比较，其中的生成角色不再作为后续实现素材。

- [三款首页设计图对比](designs/round-01/style-explorer.html)：每款包含 Web 与手机首页，可进入单张放大查看。
- [设计说明](designs/round-01/设计说明.md)：三个方向的定位、差异、参考来源及验证边界。
- 原图分别为 [森林会客厅](designs/round-01/A-forest-lounge.png)、[冒险手帐](designs/round-01/B-adventure-journal.png)、[噜咪小镇](designs/round-01/C-lumi-village.png)。
