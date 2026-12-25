/**
 * 微信内置浏览器打开 /brush/verify 后的结果页（服务端直出，不依赖脚本）。
 * 只做状态告知：验证是否通过、要不要回到原页面；不在这里展示激活码。
 */
export type WechatVerifyState =
  | 'ok'
  | 'issued'
  | 'not_wechat'
  | 'expired'
  | 'invalid'
  | 'cooldown'
  | 'error'

interface Copy {
  icon: string
  title: string
  body: string
  tone: 'good' | 'warn' | 'bad'
}

function copyFor(state: WechatVerifyState, cooldownHours: number): Copy {
  switch (state) {
    case 'ok':
      return {
        icon: '✓',
        title: '验证成功',
        body: '已通过微信扫码验证。请回到刚才打开链接的页面，激活码会自动显示。',
        tone: 'good',
      }
    case 'issued':
      return {
        icon: '✓',
        title: '已领取激活码',
        body: '激活码已经发放到原页面，请回到原页面设置用户名和密码完成注册。',
        tone: 'good',
      }
    case 'not_wechat':
      return {
        icon: '!',
        title: '请用微信「扫一扫」',
        body: '当前不是微信内置浏览器打开。请使用微信右上角「扫一扫」扫描页面上的二维码。',
        tone: 'warn',
      }
    case 'expired':
      return {
        icon: '!',
        title: '二维码已过期',
        body: '请回到原页面点击「刷新二维码」，再用微信重新扫码。',
        tone: 'warn',
      }
    case 'invalid':
      return {
        icon: '!',
        title: '二维码无效',
        body: '请回到打开链接的页面刷新二维码，再用微信重新扫码。',
        tone: 'bad',
      }
    case 'cooldown':
      return {
        icon: '!',
        title: '该微信近期已验证过',
        body: `同一个微信 ${cooldownHours} 小时内只能验证领取一次。如需为其他设备开通，请联系卖家。`,
        tone: 'warn',
      }
    case 'error':
      return {
        icon: '!',
        title: '验证失败',
        body: '验证时出了点问题，请回到原页面刷新二维码后重试。',
        tone: 'bad',
      }
  }
}

export function renderWechatVerifyHtml(state: WechatVerifyState, cooldownHours: number): string {
  const c = copyFor(state, cooldownHours)
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#f2f4f9">
<title>${c.title} · 黎曼刷题</title>
<style>
:root{--bg:#f2f4f9;--panel:#fff;--ink:#1a1f36;--ink2:#5c6478;--ink3:#8d97ad;--line:#e6eaf2;--good:#07a35a;--good-soft:#e9f8f0;--warn:#9a6a00;--warn-soft:#fff6e0;--bad:#c0392b;--bad-soft:#fdf1f1}
*{box-sizing:border-box}
html,body{margin:0;padding:0}
body{background:var(--bg);color:var(--ink);min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px 16px;font:15px/1.65 -apple-system,BlinkMacSystemFont,"PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif;-webkit-font-smoothing:antialiased}
.card{width:100%;max-width:360px;background:var(--panel);border:1px solid var(--line);border-radius:18px;padding:30px 24px 26px;text-align:center;box-shadow:0 1px 2px rgba(26,31,54,.04),0 12px 32px rgba(26,31,54,.06)}
.eyebrow{font-size:11px;letter-spacing:.16em;color:var(--ink3);font-weight:600;margin-bottom:18px}
.icon{width:58px;height:58px;border-radius:50%;margin:0 auto 14px;display:flex;align-items:center;justify-content:center;font-size:30px;font-weight:700;line-height:1}
.icon.good{background:var(--good-soft);color:var(--good)}
.icon.warn{background:var(--warn-soft);color:var(--warn)}
.icon.bad{background:var(--bad-soft);color:var(--bad)}
h1{font-size:20px;margin:0 0 8px;font-weight:700}
p{margin:0;color:var(--ink2);font-size:14px;line-height:1.7}
.foot{margin-top:20px;padding-top:14px;border-top:1px dashed var(--line);font-size:12px;color:var(--ink3)}
</style>
</head>
<body>
<div class="card">
  <div class="eyebrow">Riemann · 黎曼考研刷题</div>
  <div class="icon ${c.tone}" aria-hidden="true">${c.icon}</div>
  <h1>${c.title}</h1>
  <p>${c.body}</p>
  <div class="foot">本页面可关闭，激活码显示在打开链接的页面里</div>
</div>
</body>
</html>`
}
