import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { readSamplePublicPost } from '../../../../lib/sample-posts.server';

export const dynamic = 'force-dynamic';
type Props = { params: Promise<{ id: string }> };
const versionLabels = { VERIFIED: '版本适用性已核实', NEEDS_REVIEW: '版本适用性待复核', HISTORICAL: '历史内容' };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const post = readSamplePublicPost((await params).id);
  if (!post) notFound();
  return { title: post.title, description: post.description, openGraph: { title: post.title, description: post.description, type: 'article' } };
}

export default async function PostPage({ params }: Props) {
  const post = readSamplePublicPost((await params).id);
  if (!post) notFound();
  const displayedTime = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'long', timeStyle: 'short', hour12: false }).format(new Date(post.publishedAt));
  return <main id="main" className="reading-sheet">
    <nav aria-label="面包屑"><a href="/samples">阅读样例</a><span aria-hidden="true"> / </span><span>交流提问</span></nav>
    <article>
      <h1>{post.title}</h1>
      <div className="post-meta"><time dateTime={post.publishedAt}>{displayedTime}</time><span>{versionLabels[post.versionApplicability]}</span></div>
      <p className="note">固定测试内容 · 非真实玩家发帖</p>
      <div className="post-body">{post.paragraphs.map((paragraph, index) => <p key={index}>{paragraph}</p>)}</div>
      <section className="sources" aria-labelledby="sources-title"><h2 id="sources-title">内容来源</h2><ul>{post.sources.map(source => <li key={source.url}><a href={source.url} rel="noreferrer">{source.label}</a></li>)}</ul></section>
    </article>
  </main>;
}
