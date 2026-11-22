import {decodePublicCommunityEvent,decodePublicCommunityEventPage} from '@lumi/contracts';
import type {CommunityEventState} from '@lumi/contracts';

export class PublicEventError extends Error {
  constructor(readonly status:number) {super('活动暂不可用');}
}

async function read(path:string,signal:AbortSignal):Promise<unknown> {
  const response=await fetch('/api/v1/events'+path,{cache:'no-store',credentials:'omit',signal});
  if (!response.ok) throw new PublicEventError(response.status);
  return (await response.json()).data;
}

export async function listPublicEvents(state:CommunityEventState,signal:AbortSignal,after?:string) {
  const query=new URLSearchParams({state,...(after?{after}:{})});
  const page=decodePublicCommunityEventPage(await read('?'+query,signal));
  if (page.items.some(item=>item.state!==state) || (after && page.nextCursor===after)) throw new PublicEventError(0);
  return page;
}

export async function readPublicEvent(id:string,signal:AbortSignal) {
  const item=decodePublicCommunityEvent(await read('/'+encodeURIComponent(id),signal));
  if (item.id!==id.toLowerCase()) throw new PublicEventError(0);
  return item;
}
