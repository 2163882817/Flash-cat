import { ArrowRight, Check, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Avatar, PetArt, Tag } from '../../components';
import { useCamp } from '../../context';

export function Sidebar() {
  const { state, apply } = useCamp();
  const applied = state.applications.some(a => a.teamId === 'garden-visit');
  return <aside className="community-sidebar" aria-label="营地快捷入口">
    <h2 className="sidebar-heading">先去哪里逛逛？</h2>
    <Link className="quick-card quick-lumis" to="/lumis"><div><h3>噜咪资料</h3><p>属性与获取方式</p></div><PetArt id="jelly" /><ArrowRight className="quick-arrow" size={19} /></Link>
    <Link className="quick-card quick-lineups" to="/lineups"><div><h3>阵容交流</h3><p>思路与替代方案</p></div><PetArt id="shark" /><ArrowRight className="quick-arrow" size={19} /></Link>
    <section className="recruitment-widget"><div className="section-top"><h2>一起玩</h2><Tag>招募</Tag></div><Link to="/local/recruitments/garden-visit" className="widget-host"><Avatar pet="capy" /><div><h3>家园互访，来串门呀</h3><p>同好交流 · 轻松参与</p></div></Link><p className="widget-description">看看大家怎样安排噜咪的小家。</p><button className="button primary full-width" onClick={() => apply('garden-visit')}>{applied ? <><Check size={17} />已保存报名意向</> : <>查看招募<ArrowRight size={17} /></>}</button></section>
    <Link to="/about" className="camp-rules"><ShieldCheck size={19} /><div><strong>营地公约</strong><p>友善交流，尊重每一种玩法。</p></div></Link>
  </aside>;
}

