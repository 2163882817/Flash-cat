import { SAMPLE_POST_ID } from '../../lib/sample-posts.server';

export default function Home() {
  return <main id="main" className="reading-sheet">
    <h1>在营地，慢慢读一篇</h1>
    <p>这里是独立的 Web 阅读样例。帖子标题、正文和来源随网页一起送达，关闭 JavaScript 也能阅读。</p>
    <div className="post-entry"><h2><a href={`/samples/posts/${SAMPLE_POST_ID}`}>怎样把提问写得更清楚？</a></h2><p>带上版本、玩法和尝试过的方法，让交流更容易开始。</p></div>
    <p className="note">当前使用固定测试内容，尚未连接真实社区。</p>
  </main>;
}
