export interface MeiliSearchConfig {url:string;key:string;postsIndex:string;catalogIndex:string;lineupsIndex?:string}
export function readSearchConfig(env:Record<string,string|undefined>):MeiliSearchConfig|undefined;
