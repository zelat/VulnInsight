const apiPort = Number(process.env.PORT || 8787);
const dshPort = Number(process.env.DSH_WEB_PORT || 3080);
const [api, workbench] = await Promise.all([
  fetch(`http://127.0.0.1:${apiPort}/api/health`, { signal: AbortSignal.timeout(3500) }),
  fetch(`http://127.0.0.1:${dshPort}/`, { redirect: 'manual', signal: AbortSignal.timeout(3500) }),
]);

if (!api.ok || !(await api.json()).ok || workbench.status !== 303) {
  throw new Error('VulnInsight API or workbench is unavailable');
}
