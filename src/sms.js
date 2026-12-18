const PROVIDER = (process.env.SMS_PROVIDER || 'console').toLowerCase();

function normalizePhone(input) {
  let p = String(input || '').replace(/\D/g, '');
  if (p.startsWith('0')) p = '98' + p.slice(1);
  if (p.startsWith('0098')) p = '98' + p.slice(4);
  return p;
}

async function sendOtp(phone, code) {
  const message = `کد ورود شما به منوزا: ${code}\nاگر شما این درخواست را ندادهاید، این پیام را نادیده بگیرید.`;
  if (PROVIDER === 'kavenegar') {
    const key = process.env.KAVENEGAR_API_KEY;
    if (!key) throw new Error('KAVENEGAR_API_KEY تنظیم نشده است.');
    const url = `https://api.kavenegar.com/v1/${key}/sms/send.json?receptor=${encodeURIComponent(phone)}&message=${encodeURIComponent(message)}`;
    const r = await fetch(url);
    const json = await r.json().catch(() => ({}));
    if (json.error) throw new Error(json.error.message || 'خطا در ارسال پیامک');
    return { sent: true };
  }
  if (PROVIDER === 'ghasedak') {
    const key = process.env.GHASEDAK_API_KEY;
    if (!key) throw new Error('GHASEDAK_API_KEY تنظیم نشده است.');
    const r = await fetch('https://api.ghasedak.me/v2/sms/send/simple', {
      method: 'POST',
      headers: { 'apikey': key, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ message, receptor: phone, linenumber: process.env.GHASEDAK_LINE || '' })
    });
    const json = await r.json().catch(() => ({}));
    if (json.error) throw new Error(json.error.message || 'خطا در ارسال پیامک');
    return { sent: true };
  }
  // console mode for development
  console.log(`[OTP] ${phone} => ${code}`);
  return { sent: true, dev: true };
}

module.exports = { PROVIDER, normalizePhone, sendOtp };
