import {HttpException} from '@nestjs/common';
import {decodeObjectId} from '@lumi/contracts';

export function eventId(value:unknown) {
  try {return decodeObjectId(value);} catch {throw new HttpException('活动标识无效',400);}
}
