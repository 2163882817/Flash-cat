import { ArrowRight, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import { PetArt } from '../../components';

export function Sidebar() {
  return <aside className="community-sidebar" aria-label="营地快捷入口">
    <h2 className="sidebar-heading">先去哪里逛逛？</h2>
    <Link className="quick-card quick-lumis" to="/lumis"><div><h3>噜咪资料</h3><p>属性与获取方式</p></div><PetArt id="jelly" /><ArrowRight className="quick-arrow" size={19} /></Link>
    <Link className="quick-card quick-lineups" to="/lineups"><div><h3>阵容交流</h3><p>思路与替代方案</p></div><PetArt id="shark" /><ArrowRight className="quick-arrow" size={19} /></Link>
    <Link to="/about" className="camp-rules"><ShieldCheck size={19} /><div><strong>营地公约</strong><p>友善交流，尊重每一种玩法。</p></div></Link>
  </aside>;
}

