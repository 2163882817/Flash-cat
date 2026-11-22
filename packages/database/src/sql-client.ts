export interface DatabaseSqlClient {
  query(sql: string, values: unknown[]): Promise<{ rows: unknown[] }>;
}
