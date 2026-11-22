import {createContext,useContext,useState} from 'react';
import type {ReactNode} from 'react';
import {createPrivateFeedPositions} from './feed-state';
const Context=createContext<ReturnType<typeof createPrivateFeedPositions>|null>(null);
export const usePrivateFeedPositions=()=>useContext(Context);
export function FeedPositionScope({children}:{children:ReactNode}){
 const [positions]=useState(createPrivateFeedPositions);
 return <Context.Provider value={positions}>{children}</Context.Provider>;
}
