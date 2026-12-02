import {Modal} from '../../components';
export function BlockConfirm({nickname,blocked,busy,onCancel,onConfirm}:{nickname:string;blocked:boolean;busy:boolean;onCancel:()=>void;onConfirm:()=>void}){
  return <Modal title={blocked?'拉黑这位玩家？':'解除拉黑？'} onClose={()=>{if(!busy)onCancel();}} className="block-confirm"><p>确认{blocked?'拉黑':'解除拉黑'}「{nickname}」？</p><p className="fine-print">{blocked?'双方已有的关注关系会取消。':'解除拉黑不会自动恢复关注关系。'}</p><div className="button-row"><button className="button secondary" disabled={busy} onClick={onCancel}>取消</button><button className="button primary" disabled={busy} onClick={onConfirm}>{busy?'正在处理…':blocked?'确认拉黑':'确认解除'}</button></div></Modal>;
}
