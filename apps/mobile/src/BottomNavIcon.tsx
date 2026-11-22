import {BookOpen,Compass,House,MessageCircle,UserRound} from 'lucide-react';
import type {ReactNode} from 'react';

export type BottomNavIconName='home'|'catalog'|'discover'|'messages'|'profile';
const outlines={home:House,catalog:BookOpen,discover:Compass,messages:MessageCircle,profile:UserRound};
// Filled counterparts keep the same 24px geometry, with negative space for
// the door, book fold and compass needle so their details remain legible.
const filled:Record<BottomNavIconName,ReactNode>={
  home:<path fillRule="evenodd" d="M10.7 2.8a2 2 0 0 1 2.6 0l8 6.8a1 1 0 0 1-1.3 1.5l-.5-.4V20a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2v-9.3l-.5.4a1 1 0 0 1-1.3-1.5l8-6.8ZM10 14v8h4v-8h-4Z"/>,
  catalog:<><path d="M3.2 3.3c2.8-.7 5.7 0 8 1.7v15.2c-2.3-1.7-5.2-2.2-8-1.5A1 1 0 0 1 2 17.7V4.3a1 1 0 0 1 1.2-1Z"/><path d="M20.8 3.3c-2.8-.7-5.7 0-8 1.7v15.2c2.3-1.7 5.2-2.2 8-1.5a1 1 0 0 0 1.2-1V4.3a1 1 0 0 0-1.2-1Z"/></>,
  discover:<path fillRule="evenodd" d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm4.8 5.2-3.2 6.4-6.4 3.2 3.2-6.4 6.4-3.2Z"/>,
  messages:<path d="M12 2.5a9.5 9.5 0 0 0-8.3 14.1l-1 4a1 1 0 0 0 1.2 1.2l4-1A9.5 9.5 0 1 0 12 2.5Z"/>,
  profile:<><circle cx="12" cy="7" r="4"/><path d="M4 20a8 8 0 0 1 16 0v1a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-1Z"/></>,
};
export function BottomNavIcon({name,active}:{name:BottomNavIconName;active:boolean}){
  const Outline=outlines[name];
  return active?<svg className="bottom-nav-icon" width="23" height="23" viewBox="0 0 24 24" fill="currentColor" stroke="none" aria-hidden="true">{filled[name]}</svg>:<Outline className="bottom-nav-icon" size={23} strokeWidth={1.6} aria-hidden="true"/>;
}
