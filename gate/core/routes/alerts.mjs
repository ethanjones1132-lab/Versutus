import { alertsDeviceId } from '../usage/alerts.mjs';

export const ALERT_WRITE_SCOPES = [
  { method: 'PUT', path: /^\/v1\/alerts\/auto-start$/, scope: 'routines:manage', action: 'start Hermes again by itself' },
];

export function isAlertRoute(method, pathname) {
  return (pathname === '/v1/alerts' && (method === 'GET' || method === 'PUT'))
    || (pathname === '/v1/alerts/now' && method === 'GET')
    || (['/v1/alerts/finished', '/v1/alerts/auto-start'].includes(pathname) && method === 'PUT')
    || (pathname === '/v1/alerts/start' && method === 'POST')
    || (pathname === '/v1/alerts/brief' && method === 'PUT')
    || (pathname === '/v1/brief' && method === 'GET');
}

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

export function createAlertHandler({ alerts, readBody }) {
  return async function handleAlerts({ req, res, method, pathname, url, deviceGrant }) {
    if (!isAlertRoute(method, pathname)) return false;
    const body = method === 'GET' ? null : await readBody(req);
    try {
      if (pathname === '/v1/alerts/now') send(res, 200, await alerts.now());
      else if (pathname === '/v1/brief') {
        const id = alertsDeviceId(deviceGrant, url.searchParams.get('deviceId'));
        send(res, 200, await alerts.brief(id, url.searchParams.get('tz')?.slice(0, 64) || undefined));
      } else if (pathname === '/v1/alerts/start') {
        await alerts.startHermes(body?.id);
        send(res, 202, { ok: true });
      } else if (pathname === '/v1/alerts/auto-start') send(res, 200, await alerts.setAutoStart(body));
      else {
        const id = alertsDeviceId(deviceGrant, url.searchParams.get('deviceId'));
        if (method === 'GET') send(res, 200, await alerts.get(id));
        else if (pathname === '/v1/alerts/finished') send(res, 200, await alerts.setFinished(id, body));
        else if (pathname === '/v1/alerts/brief') send(res, 200, await alerts.setBrief(id, body));
        else send(res, 200, await alerts.put(id, body));
      }
    } catch (error) {
      const status = [400, 403, 404].includes(error?.status) ? error.status : 500;
      send(res, status, { error: { message: status === 500 ? 'Could not read or save alerts' : error.message } });
    }
    return true;
  };
}
