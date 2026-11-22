import {Link} from 'react-router-dom';
import type {LineupAttribution, LineupSource} from '@lumi/contracts';
import {lineupUrl} from './public-lineup-client';

function AttributionLink({item, label}: {item: LineupSource | null; label: string}) {
  return <p>{label}：{item
    ? <Link className="text-link" to={lineupUrl(item.lineupId, item.revisionId)}>{item.nickname ?? '社区玩家'} · 查看来源修订</Link>
    : <span className="fine-print">来源暂不可用</span>}</p>;
}

export function LineupOrigin({attribution}: {attribution: LineupAttribution}) {
  const {original, source} = attribution;
  return <section aria-label="阵容来源" className="published-lineup-section">
    <AttributionLink item={original} label="原作者"/>
    {source?.revisionId !== original?.revisionId && <AttributionLink item={source} label="直接来源"/>}
  </section>;
}
