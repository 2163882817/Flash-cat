import { ContractValidationError } from './core.ts';
import type { BrandedString } from './core.ts';
export type EmailAddress = BrandedString<'EmailAddress'>;
// Product policy: ASCII dot-atom subset, case-insensitive, no provider-specific aliases.
export function decodeEmailAddress(value: unknown): EmailAddress {
  if (typeof value !== 'string') throw new ContractValidationError('email');
  const email=value.trim().toLowerCase();
  if(email.length>254 || /[^\x21-\x7e]/.test(email)) throw new ContractValidationError('email');
  const parts=email.split('@');
  if(parts.length!==2 || !parts[0] || parts[0].length>64 || !/^[a-z0-9_%+-]+(?:\.[a-z0-9_%+-]+)*$/.test(parts[0])) throw new ContractValidationError('email');
  const labels=parts[1].split('.');
  if(labels.length<2 || labels.some(label=>label.length>63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label)) || !/^[a-z]{2,63}$/.test(labels.at(-1)!)) throw new ContractValidationError('email');
  return email as EmailAddress;
}
