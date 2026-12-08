import QRCode from 'qrcode';

function sanitizeAscii(text: string, maxLen: number): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9 ]/g, '')
    .trim()
    .toUpperCase()
    .slice(0, maxLen);
}

function tlv(id: string, value: string): string {
  const len = String(value.length).padStart(2, '0');
  return `${id}${len}${value}`;
}

function crc16Ccitt(payload: string): string {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export function generatePixPayload(params: {
  pixKey: string;
  merchantName: string;
  merchantCity: string;
  amount: number;
  txid: string;
}): string {
  const key = params.pixKey.trim().slice(0, 77);
  const name = sanitizeAscii(params.merchantName, 25) || 'ESTABELECIMENTO';
  const city = sanitizeAscii(params.merchantCity, 15) || 'BRASIL';
  const cleanTxid =
    params.txid.replace(/[^a-zA-Z0-9]/g, '').slice(0, 25) || 'RAFINHA';
  const amountStr = Math.max(0.01, params.amount).toFixed(2);

  const merchantAccountInfo = tlv(
    '26',
    tlv('00', 'BR.GOV.BCB.PIX') + tlv('01', key)
  );
  const additionalData = tlv('62', tlv('05', cleanTxid));

  const payloadWithoutCrc =
    tlv('00', '01') +
    merchantAccountInfo +
    tlv('52', '0000') +
    tlv('53', '986') +
    tlv('54', amountStr) +
    tlv('58', 'BR') +
    tlv('59', name) +
    tlv('60', city) +
    additionalData +
    '6304';

  const crc = crc16Ccitt(payloadWithoutCrc);
  return `${payloadWithoutCrc}${crc}`;
}

export async function generatePixQrDataUrl(pixCode: string): Promise<string> {
  return QRCode.toDataURL(pixCode, {
    width: 280,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#0F172A',
      light: '#FFFFFF',
    },
  });
}
