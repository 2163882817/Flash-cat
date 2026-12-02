import {PostCatalogField} from './PostCatalogField';
import {Link} from 'react-router-dom';
import {PostTaxonomyFields} from './PostTaxonomyFields';
import {postTaxonomyLabel} from '@lumi/contracts';
import type {PostClassification} from '@lumi/contracts';
import type {PostDocument} from '@lumi/contracts';
import {composePostDocument,postDocumentText,postDocumentSource} from '@lumi/contracts';
import {RichTextEditor} from './RichTextEditor';
import {COMMUNITY_POST_TYPES,POST_TYPE_LABELS,HOME_DIRECTIONS} from '@lumi/contracts';
import type {CommunityPostType,HomeDirection} from '@lumi/contracts';

export const TEMPLATE_HELP:Record<CommunityPostType,string>={
 GUIDE:'攻略需要标题、玩法和明确适用版本，正文100—30,000字。可以说明投入条件、操作步骤和局限。',
 QUESTION:'提问需要标题和至少10字的正文。可以补充目标玩法、进度、已有噜咪和尝试过的方法；版本不确定可留空。',
 PET:'至少上传并校验一张图，标题或简短说明至少填一项。玩家截图不会被标为官方验证。',
 HOME:'需要标题和一张已校验配图。可以选择作品方向，并在正文补充材料、步骤和经验。',
 CHAT:'标题选填，正文至少2字，或上传并校验一张图。随意聊聊你的冒险日常。',
};
export interface TemplateValues extends PostClassification {type?:CommunityPostType;title:string;body:string;version:string;gameplay?:string;direction?:HomeDirection;catalogEntryId?:string;richText?:boolean;sourceDocument?:PostDocument}
export function templateInput(value:TemplateValues){const document=value.richText?(value.sourceDocument&&postDocumentSource(value.sourceDocument)===value.body?value.sourceDocument:composePostDocument(value.body)):undefined;return {type:value.type??'QUESTION',title:value.title,body:document?postDocumentText(document):value.body,...(document?{document}:{}),version:value.version,...(value.catalogEntryId?{catalogEntryId:value.catalogEntryId}:{}),...(value.boardId?{boardId:value.boardId}:{}),...(value.tagIds?.length?{tagIds:value.tagIds}:{}),...(value.gameplay?{gameplay:value.gameplay}:{}),...(value.direction?{direction:value.direction}:{})};}
export function PostTemplateFields({value,disabled,onChange,onType,onFormat,onClassification,idPrefix='question'}:{value:TemplateValues;disabled:boolean;onClassification?:(value:Pick<PostClassification,'boardId'|'tagIds'>)=>void;onChange:(field:'title'|'body'|'version'|'gameplay'|'direction'|'catalogEntryId',text:string)=>void;onType?:(type:CommunityPostType)=>void;onFormat?:(enabled:boolean)=>void;idPrefix?:string}){
 const type=value.type??'QUESTION',max=type==='GUIDE'?30000:10000,titleRequired=['GUIDE','QUESTION','HOME'].includes(type);
 let visible=value.body;try{if(value.richText)visible=postDocumentText(composePostDocument(value.body));}catch{}
 return <>
 {onType?<><label htmlFor={idPrefix+'-type'}>分享类型</label><select id={idPrefix+'-type'} className="text-input" value={type} disabled={disabled} onChange={e=>onType(e.target.value as CommunityPostType)}>{COMMUNITY_POST_TYPES.map(kind=><option key={kind} value={kind}>{POST_TYPE_LABELS[kind]}</option>)}</select></>:<p className="question-help">分享类型：{POST_TYPE_LABELS[type]}，修订时保持不变。</p>}
 {onClassification&&<PostTaxonomyFields value={value} disabled={disabled} onChange={onClassification} idPrefix={idPrefix}/>}
 <PostCatalogField value={value.catalogEntryId} disabled={disabled} onChange={id=>onChange('catalogEntryId',id??'')} idPrefix={idPrefix}/>
 <p className="question-help" role="status">{TEMPLATE_HELP[type]}</p>
 <label htmlFor={idPrefix+'-title'}>标题{titleRequired?'（必填）':'（选填）'} <span>{[...value.title.trim()].length}/60</span></label><input id={idPrefix+'-title'} className="text-input" value={value.title} maxLength={120} required={titleRequired} disabled={disabled} onChange={e=>onChange('title',e.target.value)} placeholder={type==='QUESTION'?'一句话说清你遇到的问题':'为这次分享起个标题'}/>
 <label htmlFor={idPrefix+'-body'}>{type==='PET'?'简短说明':'正文'} <span>{[...visible.trim()].length}/{max.toLocaleString('en-US')}</span></label><RichTextEditor id={idPrefix+'-body'} value={value.body} enabled={!!value.richText} disabled={disabled} max={max} onChange={text=>onChange('body',text)} onFormat={enabled=>onFormat?.(enabled)}/>
 {(type==='GUIDE'||type==='QUESTION')&&<><label htmlFor={idPrefix+'-gameplay'}>目标玩法{type==='GUIDE'?'（必填）':'（选填）'}</label><input id={idPrefix+'-gameplay'} className="text-input" value={value.gameplay??''} maxLength={120} required={type==='GUIDE'} disabled={disabled} onChange={e=>onChange('gameplay',e.target.value)} placeholder="例如：探索、培养或活动挑战"/></>}
 {type==='HOME'&&<><label htmlFor={idPrefix+'-direction'}>作品方向（选填）</label><select id={idPrefix+'-direction'} className="text-input" value={value.direction??''} disabled={disabled} onChange={e=>onChange('direction',e.target.value)}><option value="">暂不选择</option>{Object.entries(HOME_DIRECTIONS).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></>}
 <label htmlFor={idPrefix+'-version'}>适用版本{type==='GUIDE'?'（必填）':'（选填）'}</label><input id={idPrefix+'-version'} className="text-input" value={value.version} maxLength={120} required={type==='GUIDE'} disabled={disabled} onChange={e=>onChange('version',e.target.value)} placeholder={type==='GUIDE'?'填写本攻略实际适用的版本':'不确定可留空，将标为“版本未说明”'}/>
 </>;
}
export function PostTemplateMeta({value}:{value:TemplateValues}){return <>{POST_TYPE_LABELS[value.type??'QUESTION']} · {value.version}{value.gameplay?' · '+value.gameplay:''}{value.direction?' · '+HOME_DIRECTIONS[value.direction]:''}{postTaxonomyLabel(value)?' · '+postTaxonomyLabel(value):''}</>;}

export function PostCatalogLink({id}:{id?:string}){return id?<p className="question-help"><Link to={'/lumis/'+id}>查看作者关联的噜咪资料</Link> · 关联由作者选择，不代表官方验证。</p>:null;}
