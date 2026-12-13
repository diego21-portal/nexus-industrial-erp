import { argon2, randomBytes, timingSafeEqual } from 'node:crypto';

const SALT_BYTES = 16;
const DIGEST_BYTES = 32;
const MAX_PASSWORD_BYTES = 1_024;
const ARGON_PARAMETERS = { parallelism: 1, tagLength: DIGEST_BYTES, memory: 19_456, passes: 2 };
const HASH_PREFIX = 'v=19$m=19456,t=2,p=1';
const HASH_PATTERN = /^\$argon2id\$v=19\$m=19456,t=2,p=1\$([A-Za-z0-9+/]{22})\$([A-Za-z0-9+/]{43})$/;
const DUMMY_SALT = Buffer.alloc(SALT_BYTES);
const DUMMY_HASH = Buffer.alloc(DIGEST_BYTES);

export function isPasswordInput(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && Buffer.byteLength(value) <= MAX_PASSWORD_BYTES;
}

function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    argon2('argon2id', { ...ARGON_PARAMETERS, message: password, nonce: salt }, (error, digest) => {
      if (error) {
        reject(error);
      } else {
        resolve(digest);
      }
    });
  });
}

export async function hashPassword(password: string): Promise<string> {
  if (!isPasswordInput(password)) {
    throw new RangeError('Password length is outside the allowed range.');
  }
  const salt = randomBytes(SALT_BYTES);
  const digest = await derive(password, salt);
  const components = [salt, digest].map(value => value.toString('base64').replace(/=+$/, ''));
  return `$argon2id$${HASH_PREFIX}$${components.join('$')}`;
}

export async function verifyPassword(password: string, encoded?: string): Promise<boolean> {
  if (!isPasswordInput(password)) return false;
  const parsed = encoded && HASH_PATTERN.exec(encoded);
  const salt = parsed ? Buffer.from(parsed[1], 'base64') : DUMMY_SALT;
  const expected = parsed ? Buffer.from(parsed[2], 'base64') : DUMMY_HASH;
  const digest = await derive(password, salt);
  const matches = timingSafeEqual(expected, digest);
  return !!parsed && matches;
}
