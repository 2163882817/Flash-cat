# ADR-0007：Capacitor 原生入口与工具链

日期：2026年10月28日。范围：S0-7-2，原生工程与资源同步已验证；APK、设备与 iOS 验证尚未完成。

依据《05_功能开发顺序》S0 第 7 项和《03_开发技术文档》第 14 节，在 apps/mobile 的现有 Vite 客户端上使用 Capacitor，保持 Next.js SSR 与原生资源构建独立。

## 工程决定

- @capacitor/core、@capacitor/android、@capacitor/cli 统一锁定 8.5.3，使用官方 CLI 模板生成 android/，不手写替代原生宿主。
- 配置使用 JSON；webDir 为 ../../dist，复用根 Vite 构建和 public 素材，不修改原社区页面、路由和持久化模型。
- 使用测试 applicationId com.example.lumicamp 和名称“噜咪营地验证版”，保留模板图标，尚无正式分发身份或签名。
- 仅本地资源，禁止 server.url、allowNavigation、明文和混合内容；不始终开启 WebView 调试，关闭自动备份。最小 Manifest 仅 INTERNET；无推送/Firebase 插件或附加权限。
- 保留 Gradle Wrapper JAR 和 Android 源码；同步副本、配置副本、Gradle 本地状态及构建输出不入库。使用 native:sync 从受控网页构建重新生成副本，不能手工改副本交付。

官方模板实际生成 minSdk 24、compile/targetSdk 36、AGP 8.13.0、Gradle 8.14.3，Java 源码级别 21。版本来自本次已安装包与模板核对，不使用 latest 作为工程依赖。

## 检查与构建边界

根 native:check 校验工程结构、版本、测试标识、资源目录及限制配置，不要求 SDK，纳入 pnpm check。native:sync 先构建再 cap sync android，并比较 dist 与原生副本每个文件的 SHA256；缺失、内容不符或额外旧文件均失败，仅允许生成的 Cordova 桥接文件例外。

native:doctor 读取 JAVA_HOME 的 JDK release 与 java/javac、Android SDK 平台/Build Tools 文件，单独报告 adb；不启动旧 Java 下载器、不下载 SDK，不把目录存在当成真实编译通过。缺项退出 1，native:build 会在 Gradle 之前停止。具备工具链后构建脚本使用包装器执行 assembleDebug，Gradle 缓存位于根 .cache/gradle，不修改全局 Java、SDK 或 Gradle 设置。

当前环境变量指向失效 E 盘目录；发现的 Microsoft JDK 为 11，无可用 JDK 21、SDK/API 36、Build Tools 或 adb。当前 Windows 路径含中文，后续编译建议 ASCII 路径检出。本次只记录阻塞，不提供虚构 APK、安装或原生能力结果。关闭调试的配置也不等于发布签名与分发流程已完成。

## iOS 与后续

当前 Windows 无法编译和签名 iOS，尚未取得 macOS runner 或 Apple 团队/证书。下一次有授权环境时，按移动包 README 的取得清单配置 Xcode、命令行工具、同版 iOS 依赖与 SPM 新模板，并分别验收模拟器、真机和归档。Capacitor 8.5 调整了 iOS UIScene 生命周期，不能以旧模板代替验证。

目前 App 内仍为本地演示。安全凭据、Android 返回与深链、原生选图/分享、权限与前后台恢复均随 S1/S2 的平台能力试验补齐，不能据此记为全量原生 App 完成。

参考：[官方环境](https://capacitorjs.com/docs/getting-started/environment-setup)、[Android](https://capacitorjs.com/docs/android)、[8.0 模板基线](https://capacitorjs.com/docs/updating/8-0)、[8.5 变化](https://capacitorjs.com/docs/updating/8-5)。实际执行结果见[开发进度](../07_开发进度与验收.md)。
