export class AppError extends Error {
  status: number; code: string;
  constructor(status: number, code: string, message: string) { super(message); this.name = 'AppError'; this.status = status; this.code = code; }
}

export const isDup = (e: any, key?: string): boolean => {
  if (!e) return false;
  const mongoDup = e.code === 11000 || e.code === '11000' || e.codeName === 'DuplicateKey';
  const legacyDup = e.code === 'ER_DUP_ENTRY';
  if (!mongoDup && !legacyDup) return false;
  if (!key) return true;
  const msg = String(e.message || e.sqlMessage || '');
  const kp = e.keyPattern && typeof e.keyPattern === 'object' ? Object.keys(e.keyPattern).join(',') : '';
  return msg.includes(key) || kp.includes(key);
};
