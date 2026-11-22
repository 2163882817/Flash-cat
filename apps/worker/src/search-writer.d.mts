import type {MeiliSearchConfig} from '@lumi/server-domain/search-config';
export function readSearchWriterConfig(env:NodeJS.ProcessEnv):(MeiliSearchConfig&{synonyms?:Record<string,string[]>})|undefined;
export class MeiliSearchWriter {
 readonly identity:string;
 readonly kinds:readonly string[];
 constructor(config:MeiliSearchConfig&{synonyms?:Record<string,string[]>},request?:typeof fetch);
 initialize():Promise<{initialized:boolean}>;
 upsert(kind:string,document:unknown):Promise<number>;
 remove(kind:string,id:string,generation:number,inclusive:boolean):Promise<number>;
 task(kind:string,uid:number):Promise<'pending'|'succeeded'|'failed'>;
}
