import { createHmac, randomInt } from 'node:crypto';

export interface SmsVerification {
  digest(session: string, phone: string, code: string): string;
  send(to: string, code: string): Promise<void>;
}

export const newCode = () => String(randomInt(100000, 1000000));

export function meliPayamak(env: NodeJS.ProcessEnv, request = fetch): SmsVerification | undefined {
  const username = env.BESRAH_MELIPAYAMAK_USERNAME?.trim();
  const password = env.BESRAH_MELIPAYAMAK_PASSWORD;
  const bodyId = env.BESRAH_MELIPAYAMAK_BODY_ID?.trim();
  const secret = env.BESRAH_OTP_SECRET;
  if (env.BESRAH_SMS_ENABLED !== '1' || !username || !password?.trim() || !bodyId ||
      !/^[1-9]\d{0,9}$/.test(bodyId) || !secret || secret.length < 32) return undefined;
  return {
    digest: (session, phone, code) => createHmac('sha256', secret).update(JSON.stringify([session, phone, code])).digest('hex'),
    async send(to, code) {
      if (!/^09\d{9}$/.test(to) || !/^\d{6}$/.test(code)) throw Error('invalid_sms');
      const response = await request('https://rest.payamak-panel.com/api/SendSMS/BaseServiceNumber', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
        body: new URLSearchParams({ username, password, bodyId, to, text: code }),
      });
      if (!response.ok) throw Error('sms_unavailable');
      const result = await response.json() as { RetStatus?: number; Value?: string | number };
      if (Number(result?.RetStatus) !== 1 || !/^[1-9]\d{9,}$/.test(String(result.Value))) throw Error('sms_rejected');
    },
  };
}
