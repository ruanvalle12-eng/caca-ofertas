const http = require('node:http');
const crypto = require('node:crypto');
const { URL } = require('node:url');

const PORT = Number(process.env.PORT || 10000);
const FRONTEND = process.env.FRONTEND_ORIGIN || 'https://caca-ofertas-sgac.onrender.com';
const states = new Map();
const tokens = new Map(); // Temporary test storage only: free Render instances have no persistent disk.
const providers = {
  mercadolivre: { env: ['ML_CLIENT_ID', 'ML_CLIENT_SECRET'], label: 'Mercado Livre' },
  instagram: { env: ['META_APP_ID', 'META_APP_SECRET'], label: 'Instagram' },
  tiktok: { env: ['TIKTOK_CLIENT_KEY', 'TIKTOK_CLIENT_SECRET'], label: 'TikTok' }
};

function send(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': FRONTEND,
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify(data));
}
function redirect(res, url) {
  res.writeHead(302, { Location: url, 'Cache-Control': 'no-store' });
  res.end();
}
function configured(provider) {
  return providers[provider].env.every(k => Boolean(process.env[k]));
}
function makeState(provider, redirectUri) {
  const state = crypto.randomBytes(24).toString('hex');
  states.set(state, { provider, redirectUri, createdAt: Date.now() });
  return state;
}
function cleanStates() {
  for (const [k, v] of states) if (Date.now() - v.createdAt > 10 * 60 * 1000) states.delete(k);
}
async function bodyForm(url, values) {
  const body = new URLSearchParams(values);
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error_description || data.error || data.message || 'Falha ao trocar autorização por token');
  return data;
}
async function handle(req, res) {
  if (req.method === 'OPTIONS') { send(res, 204, {}); return; }
  const base = 'https://' + (req.headers.host || 'localhost');
  const u = new URL(req.url, base);
  if (req.method === 'GET' && u.pathname === '/health') {
    send(res, 200, { ok: true, service: 'caca-ofertas-integrations', mode: 'test' }); return;
  }
  if (req.method === 'GET' && u.pathname === '/api/status') {
    const status = {};
    for (const [key, p] of Object.entries(providers)) status[key] = {
      label: p.label, configured: configured(key), connected: tokens.has(key),
      missing: p.env.filter(k => !process.env[k])
    };
    status.claude = { label: 'Claude API', configured: Boolean(process.env.ANTHROPIC_API_KEY), connected: Boolean(process.env.ANTHROPIC_API_KEY), missing: process.env.ANTHROPIC_API_KEY ? [] : ['ANTHROPIC_API_KEY'] };
    status.amazon = { label: 'Amazon Creators API', configured: ['AMAZON_CLIENT_ID','AMAZON_CLIENT_SECRET','AMAZON_PARTNER_TAG'].every(k => Boolean(process.env[k])), connected: false, missing: ['AMAZON_CLIENT_ID','AMAZON_CLIENT_SECRET','AMAZON_PARTNER_TAG'].filter(k => !process.env[k]) };
    status.shopee = { label: 'Shopee Afiliados', configured: ['SHOPEE_APP_ID','SHOPEE_APP_SECRET'].every(k => Boolean(process.env[k])), connected: false, missing: ['SHOPEE_APP_ID','SHOPEE_APP_SECRET'].filter(k => !process.env[k]) };
    send(res, 200, { ok: true, mode: 'temporary-test', providers: status, warning: 'Tokens OAuth ficam apenas na memória desta instância gratuita e podem ser perdidos em reinicializações ou suspensão.' }); return;
  }
  const start = u.pathname.match(/^\/auth\/(mercadolivre|instagram|tiktok)\/start$/);
  if (req.method === 'GET' && start) {
    const provider = start[1];
    if (!configured(provider)) { redirect(res, FRONTEND + '/plugins.html?connect=missing_' + provider); return; }
    const redirectUri = base + '/auth/' + provider + '/callback';
    const state = makeState(provider, redirectUri);
    let auth;
    if (provider === 'mercadolivre') {
      auth = new URL('https://auth.mercadolivre.com.br/authorization');
      auth.search = new URLSearchParams({ response_type: 'code', client_id: process.env.ML_CLIENT_ID, redirect_uri: redirectUri, state }).toString();
    } else if (provider === 'instagram') {
      auth = new URL('https://www.instagram.com/oauth/authorize');
      auth.search = new URLSearchParams({ enable_fb_login: '0', force_authentication: '1', client_id: process.env.META_APP_ID, redirect_uri: redirectUri, response_type: 'code', scope: 'instagram_business_basic,instagram_business_content_publishing', state }).toString();
    } else {
      auth = new URL('https://www.tiktok.com/v2/auth/authorize/');
      auth.search = new URLSearchParams({ client_key: process.env.TIKTOK_CLIENT_KEY, response_type: 'code', scope: 'user.info.basic,video.publish', redirect_uri: redirectUri, state }).toString();
    }
    redirect(res, auth.toString()); return;
  }
  const callback = u.pathname.match(/^\/auth\/(mercadolivre|instagram|tiktok)\/callback$/);
  if (req.method === 'GET' && callback) {
    const provider = callback[1], state = u.searchParams.get('state'), saved = states.get(state);
    if (!saved || saved.provider !== provider || Date.now() - saved.createdAt > 10 * 60 * 1000) {
      redirect(res, FRONTEND + '/plugins.html?connect=invalid_state'); return;
    }
    states.delete(state);
    const code = u.searchParams.get('code');
    if (!code || u.searchParams.get('error')) {
      redirect(res, FRONTEND + '/plugins.html?connect=denied_' + provider); return;
    }
    try {
      let data;
      if (provider === 'mercadolivre') {
        data = await bodyForm('https://api.mercadolibre.com/oauth/token', {
          grant_type: 'authorization_code', client_id: process.env.ML_CLIENT_ID,
          client_secret: process.env.ML_CLIENT_SECRET, code, redirect_uri: saved.redirectUri
        });
      } else if (provider === 'instagram') {
        data = await bodyForm('https://api.instagram.com/oauth/access_token', {
          client_id: process.env.META_APP_ID, client_secret: process.env.META_APP_SECRET,
          grant_type: 'authorization_code', redirect_uri: saved.redirectUri, code
        });
      } else {
        data = await bodyForm('https://open.tiktokapis.com/v2/oauth/token/', {
          client_key: process.env.TIKTOK_CLIENT_KEY, client_secret: process.env.TIKTOK_CLIENT_SECRET,
          code, grant_type: 'authorization_code', redirect_uri: saved.redirectUri
        });
      }
      tokens.set(provider, { ...data, savedAt: Date.now() });
      redirect(res, FRONTEND + '/plugins.html?connect=success_' + provider);
    } catch (e) {
      redirect(res, FRONTEND + '/plugins.html?connect=error_' + provider);
    }
    return;
  }
  if (req.method === 'GET' && u.pathname === '/api/test/mercadolivre') {
    const t = tokens.get('mercadolivre');
    if (!t || !t.access_token) { send(res, 401, { ok: false, error: 'Mercado Livre ainda não conectado nesta sessão de teste.' }); return; }
    try {
      const r = await fetch('https://api.mercadolibre.com/users/me', { headers: { Authorization: 'Bearer ' + t.access_token } });
      const data = await r.json();
      if (!r.ok) throw new Error(data.message || 'Falha ao consultar conta');
      send(res, 200, { ok: true, id: data.id, nickname: data.nickname, site_id: data.site_id });
    } catch (e) { send(res, 502, { ok: false, error: 'A autorização existe, mas o teste da conta falhou.' }); }
    return;
  }
  if (req.method === 'GET' && u.pathname === '/api/test/instagram') {
    const t = tokens.get('instagram');
    if (!t || !t.access_token) { send(res, 401, { ok: false, error: 'Instagram ainda não conectado nesta sessão de teste.' }); return; }
    try {
      const r = await fetch('https://graph.instagram.com/me?fields=user_id,username&access_token=' + encodeURIComponent(t.access_token));
      const data = await r.json();
      if (!r.ok) throw new Error('Falha');
      send(res, 200, { ok: true, user_id: data.user_id, username: data.username });
    } catch { send(res, 502, { ok: false, error: 'Autorizado, mas não foi possível consultar o perfil.' }); }
    return;
  }
  if (req.method === 'GET' && u.pathname === '/api/test/tiktok') {
    const t = tokens.get('tiktok');
    if (!t || !t.access_token) { send(res, 401, { ok: false, error: 'TikTok ainda não conectado nesta sessão de teste.' }); return; }
    try {
      const r = await fetch('https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name', { headers: { Authorization: 'Bearer ' + t.access_token } });
      const data = await r.json();
      if (!r.ok || data.error?.code !== 'ok') throw new Error('Falha');
      send(res, 200, { ok: true, user: data.data?.user });
    } catch { send(res, 502, { ok: false, error: 'Autorizado, mas não foi possível consultar o perfil.' }); }
    return;
  }
  send(res, 404, { ok: false, error: 'Rota não encontrada' });
}
http.createServer((req, res) => {
  cleanStates();
  handle(req, res).catch(() => send(res, 500, { ok: false, error: 'Erro interno no serviço de integrações.' }));
}).listen(PORT, '0.0.0.0', () => console.log('Caça Ofertas integrations API listening on ' + PORT));
