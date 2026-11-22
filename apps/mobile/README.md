# @lumi/mobile

React、TypeScript、Vite 本地社区演示客户端，支持桌面和手机浏览器。已增加 Capacitor 8.5.3 配置与 Android 验证工程；资源同步已验证，APK 编译、安装与真机能力尚未验证，iOS 工程尚未创建。

在仓库根目录执行 `pnpm dev`、`pnpm check`、`pnpm build`、`pnpm preview`。也可使用 `pnpm --filter @lumi/mobile <命令>` 单独调度本包。

公共素材读取根 `public/`，生产构建写入根 `dist/`。开发与预览保持 `127.0.0.1:5173`、`127.0.0.1:4173`。本机存储键保持不变；本地持久化与创作模块现已分别提取，职责及实际验证见工程进度。

## 原生工程与命令

在仓库根目录执行：

```powershell
pnpm native:check   # 配置与 Android 源码检查，不要求本机安装 SDK
pnpm native:sync    # Vite 构建 → cap sync android → 校验 11 个资源的 SHA256
pnpm native:doctor  # JDK/SDK 文件预检；不就绪则退出失败，不下载工具
pnpm native:build   # 先 doctor，再同步资源，最后 Gradle assembleDebug
```

原生配置位于 [capacitor.config.json](capacitor.config.json)，webDir 指向根 dist。Android 源码位于 android/，使用 Gradle Wrapper，无需单独安装全局 Gradle。同步副本、构建目录、local.properties 和签名材料不入库；Wrapper JAR、Activity、Manifest、资源模板与 Gradle 配置保留在源码中。

验证包名称为“噜咪营地验证版”，测试 applicationId 为 com.example.lumicamp，尚非正式分发标识。只装载本地资源，没有 server.url 或 allowNavigation；禁用明文、混合内容与始终开启的 WebView 调试，Manifest 关闭备份，仅声明 INTERNET。保留 Capacitor 默认占位图标，正式品牌图标与签名另行制作。

原生项目仍运行当前本地演示，不接入真实登录、后端或跨设备数据。浏览器 localStorage 与 App WebView 存储分别独立，不执行迁移或把演示记录当作真实账号数据。

## Android 环境与当前阻塞

登录设备管理（F02）已按用户要求移除。当前账号可通过“我的”页面的退出确认框退出登录。

浏览器身份补充（F01）：已登录账号在支持 Web Locks 的浏览器中于进入页面、回到前台/获得焦点及前台每 15 分钟通过 /auth/refresh 轮换 HttpOnly Cookie；账号凭据不进入前端 JSON 或本机存储。配置、刷新、登录和退出共享跨标签锁；后台不轮询，401 清除账号展示，临时网络错误保留已知身份。无 Web Locks 时保持原固定期限会话，不自动轮换。本轮不代表 Capacitor 原生凭据安全存储或原生网络认证已接通。

选定模板：Java 源码级别 21、minSdk 24、compile/targetSdk 36、AGP 8.13.0、Gradle 8.14.3。建议 Android Studio 2025.2.1 或以上，使用其 JDK 21，并安装 platforms;android-36、build-tools;36.0.0、platform-tools。doctor 只做文件与版本声明预检，不能替代真实编译。

当前 Windows 环境：JAVA_HOME 指向不存在的 E:\jdk；ANDROID_HOME 指向不存在的 E:\sdk\android-sdk-windows；可发现的其他 JDK 为 11，不满足本项目要求，未找到有效 Android Studio/SDK/adb。因此 native:doctor 与 native:build 均明确失败，未生成 APK。当前项目路径含中文，实际 Android 构建建议使用 ASCII 路径检出，避免 AGP 与本地工具路径限制。

具备环境后，在当前 PowerShell 会话配置真实路径，例如：

```powershell
$env:JAVA_HOME = 'C:\Program Files\Android\Android Studio\jbr'
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
pnpm native:doctor
pnpm native:build
```

路径仅为安装后的常见位置，不代表本机已存在，也不修改用户级变量。首次 Gradle 构建还需下载 Wrapper 与 Maven 依赖。成功后的调试 APK 位于 android/app/build/outputs/apk/debug/app-debug.apk；本次该文件不存在，不能当作已交付安装包。通过 adb 安装后仍须实测启动、详情返回、选图、杀进程恢复和离线行为，再补签名分发验收。

## iOS 取得路径与验收计划

当前为 Windows，无可用 macOS runner、Xcode、开发者团队或证书，iOS 原生验收未完成。后续使用用户提供的 Mac 或受控 macOS runner，在获准的环境中安装 Xcode 26+ 与命令行工具；采用 Capacitor 8.5 的新模板与 SPM（iOS 15+），避免复制旧的生命周期模板。届时增加同补丁 @capacitor/ios、生成 ios 工程并提交锁文件。

先在模拟器验证启动与导航，再在有签名授权的设备验证选图、返回、分享和恢复。真机/归档还需实际 Bundle ID、Apple 团队、签名证书及 provisioning profile；凭据由 runner 的安全存储管理。当前没有绑定云构建账户或代为创建账号，后续将取得方式与执行证据写入进度。

技术依据：[Capacitor 环境要求](https://capacitorjs.com/docs/getting-started/environment-setup)、[8.0 Android 基线](https://capacitorjs.com/docs/updating/8-0)、[8.5 iOS 生命周期](https://capacitorjs.com/docs/updating/8-5)。决策见 [ADR-0007](../../docs/adr/0007_Capacitor原生入口与工具链.md)，实际结果见[开发进度](../../docs/07_开发进度与验收.md)。

## 登录后返回原任务（F03，浏览器）

未登录时从顶部“邮箱登录”或设备页“前往邮箱登录”进入，会用 returnTo 保存站内路径、查询条件和锚点；刷新登录页、切换注册/登录和本地协议往返均保留目标。注册/登录确认成功后使用 replace 导航，避免返回键再次停在已完成的登录步骤。错误码或请求失败留在登录页，保留输入与目标。只有带有效目标的已登录访问才自动继续；直接打开 /login 仍可查看账号和退出。

login-return.ts 只允许当前已实现的客户端路由，拒绝外部地址、协议相对地址、反斜线、控制字符、编码路径穿越、登录/协议页循环及 /api、/assets、/admin 等非业务页面。缺失、重复、过长或非法目标在成功登录后回退首页；返回路径不进入本机存储，不参与后端身份校验。本地协议可携带已验证目标，外部正式协议 URL 保持原样，不向其附加任务地址。

本项不接通尚未实现的 /create 等路由，不自动继续发布/报名等写操作，不绑定游客草稿，也不实现通用列表分页缓存或任意滚动位置恢复；已有筛选和页面锚点由目标 URL 恢复。Android/iOS 原生回跳与真机验收未由浏览器测试证明。


## S3-8-2 真实社区页面交互

PublicFeed成功加载（含空列表）、PublicQuestion详情成功读取后，usePageInteraction仅对已核定登录账号上报FEED_VIEWED/POST_VIEWED。未登录、加载中、失败或404不报；不读完整URL、搜索词、正文或设备标识。按账号/会话代次/导航key/类型/对象在当前应用内存保存稳定事件ID，最多128项；同导航刷新和StrictMode重复effect复用同ID，作用域切换清空，刷新浏览器会清空内存并作为新的访问。无localStorage、匿名ID或离线持久队列。

客户端POST独立于公共账户写锁，每次3秒超时，网络或5xx最多以同ID重试一次；4xx不重试，卸载或作用域变化中止。CSRF复用既有配置，配置初始化GET增加3秒超时，配置初始化阶段仍使用既有账户锁；已取消导航在取得锁后跳过配置读取，事件POST本身不占写锁。上报失败只丢弃本次交互，不切换登录、不展示业务错误、不自动排队补发；属于尽力采集，不能声称每次浏览都被记录。只接收不带排除判定的统一回执，数据资格由服务端决定。
