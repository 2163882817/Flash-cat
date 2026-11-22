interface DatabaseSqlClient {query(sql:string,values:unknown[]):Promise<{rows:unknown[]}>}
interface Database extends DatabaseSqlClient {transaction<T>(run:(tx:DatabaseSqlClient)=>Promise<T>):Promise<T>}
export function publishQuestion(tx:DatabaseSqlClient,postId:string):Promise<string>;
export function publishApproved(db:Database,report?:(summary:unknown)=>void):Promise<void>;
