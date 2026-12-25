/**
 * 二维码渲染：用 qrcode 库生成 PNG，走独立图片地址（/brush/api/verify-qr?t=...）。
 * 用 PNG <img> 而不是内联 SVG，是为了让手机端微信能「长按识别图中二维码」。
 */
import QRCode from 'qrcode'

/** 把文本渲染成 PNG 二维码（默认 520px，留 2 格静区，微信长按可识别）。 */
export function renderQrPng(text: string, widthPx = 520): Promise<Buffer> {
  return QRCode.toBuffer(text, {
    type: 'png',
    width: widthPx,
    margin: 2,
    errorCorrectionLevel: 'M',
  })
}
