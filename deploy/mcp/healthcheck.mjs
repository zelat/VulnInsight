const response = await fetch(`http://127.0.0.1:${process.env.MCP_HTTP_PORT || 8790}/health`, {
  signal: AbortSignal.timeout(4000),
});
if (!response.ok || (await response.json()).status !== 'ok') process.exitCode = 1;
