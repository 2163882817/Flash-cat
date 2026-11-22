import type { DatabaseSqlClient } from '@lumi/database';
export type EmailPurpose='REGISTER'|'LOGIN'|'DELETE'|'RESTORE';
export interface AuthDatabase {
  query: DatabaseSqlClient['query'];
  transaction<T>(run:(tx:DatabaseSqlClient)=>Promise<T>):Promise<T>;
  close():Promise<void>;
}
export interface EmailDelivery {email:string; code:string; challengeId:string; purpose:EmailPurpose; expiresAt:string}
export interface EmailSender { send(delivery:EmailDelivery):Promise<void>; close?():Promise<void>|void }
export interface AuthPolicy {userAgreementVersion:string;privacyPolicyVersion:string;userAgreementUrl:string;privacyPolicyUrl:string}
export interface AuthSettings {
  channel:'isolated-test'|'smtp';namespace:'local'|'staging'|'production';environment:string;
  origins:readonly string[];secureCookie:boolean;policy:AuthPolicy;
  encryptionKey:Uint8Array;lookupKey:Uint8Array;credentialKey:Uint8Array;otpKey:Uint8Array;sourceKey:Uint8Array;csrfKey:Uint8Array;
}
export type EmailChannelConfig={channel:'disabled'}|{channel:'isolated-test';environment:'development'|'test'}|{channel:'smtp';environment:string};
