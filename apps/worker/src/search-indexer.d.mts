interface Client {query(sql:string,values:unknown[]):Promise<{rows:unknown[]}>}
interface Database extends Client {transaction<T>(run:(tx:Client)=>Promise<T>):Promise<T>}
export interface SearchWriter {readonly identity?:string;upsert(kind:string,document:unknown):Promise<number>;remove(kind:string,id:string,generation:number,inclusive:boolean):Promise<number>;task(kind:string,uid:number):Promise<'pending'|'succeeded'|'failed'>}
export function consumeSearchIndex(db:Database,writer:SearchWriter):Promise<boolean>;
export function startSearchIndexer(db:Database,writer:SearchWriter,report?:(summary:unknown)=>void):{close():Promise<void>};
