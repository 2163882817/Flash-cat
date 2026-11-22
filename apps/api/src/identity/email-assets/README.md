# 验证码邮件素材

- hero.jpg：来自项目 public/assets/lumi/hero.png；仅居中裁切并缩小至 1280×512、JPEG 压缩，不重绘角色。
- logo.png：逐字节复制 public/assets/lumi/logo.png。
- footer.png：从 designs/email-verification/footer-source.svg 导出的浅紫底纹；未复用设计截图里的文案。
- shield.png：本地矢量绘制的紫色盾牌提示图标。

生成文件直接随源码保存，API 构建由 scripts/copy-email-assets.mjs 复制至 dist/identity/email-assets。运行时使用相对 import.meta.url 的固定资源路径读取 Buffer，再作为 CID 附件传给 Nodemailer，不依赖启动目录、站点域名或外链下载。

需要重新生成素材时，在仓库根目录安装/准备 Sharp，运行 `node designs/email-verification/prepare-assets.mjs`；也可将 Sharp 的模块目录作为第一个参数。设计时的源文件与 SHA256 清单位于 designs/email-verification，生产构建无需 Sharp。
