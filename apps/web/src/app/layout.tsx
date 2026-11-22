import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './styles.css';

export const metadata: Metadata = {
  title: { default: '噜咪营地 · 公开分享', template: '%s · 噜咪营地' },
  description: '噜咪营地玩家提问与交流。',
  // Test fixtures must never be advertised as live community content.
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="zh-CN"><body>
    <a className="skip-link" href="#main">跳到正文</a>
    <header className="site-header"><a className="brand" href="/">噜咪营地</a><span>独立玩家社区 · 冒险分享</span></header>
    {children}
    <footer className="site-footer">当前供受控验收使用，内容以服务端最新审核状态为准。</footer>
  </body></html>;
}
