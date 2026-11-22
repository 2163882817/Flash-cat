 'use client';
export default function ErrorPage({reset}:{reset:()=>void}){return <main id="main" className="reading-sheet"><h1>暂时无法读取分享</h1><p>阅读服务暂时不可用，请稍后重试。</p><button className="reading-action" onClick={()=>reset()}>重新读取</button></main>;}
