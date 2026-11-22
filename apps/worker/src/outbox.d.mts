interface DatabaseSqlClient {query(sql:string,values:unknown[]):Promise<{rows:unknown[]}>}
interface Database extends DatabaseSqlClient {transaction<T>(run:(tx:DatabaseSqlClient)=>Promise<T>):Promise<T>}
export function consumeOne(db:Database):Promise<boolean>;
export function startWorker(db:Database,report?:(summary:unknown)=>void):{close():Promise<void>};
