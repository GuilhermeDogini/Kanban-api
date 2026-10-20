import { Global, Module } from '@nestjs/common';
import { config } from '../config';
import { DisabledStorage } from './disabled.storage';
import { S3Storage } from './s3.storage';
import { OBJECT_STORAGE, type ObjectStorage } from './types';

@Global()
@Module({
  providers: [
    {
      provide: OBJECT_STORAGE,
      useFactory: (): ObjectStorage => (config.storage ? new S3Storage(config.storage) : new DisabledStorage()),
    },
  ],
  exports: [OBJECT_STORAGE],
})
export class StorageModule {}
