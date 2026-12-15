// Minimal oasm-connectors protocol client used in runtime tests.
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const grpc = require('@grpc/grpc-js');
const protoLoader = require('@grpc/proto-loader');

const here = dirname(fileURLToPath(import.meta.url));
const protoPath = resolve(here, '../../resources/connectors/connector.proto');
const definition = protoLoader.loadSync(protoPath, {
  keepCase: false,
  longs: String,
  enums: String,
  defaults: true,
  oneofs: true,
});
const loaded = grpc.loadPackageDefinition(definition);
const ConnectorService = loaded.connector.ConnectorService;

const address = process.env.WORKER_GRPC_ADDR;
const executionId = process.env.EXECUTION_ID;
const jobId = process.env.JOB_ID;
const tool = process.env.TOOL;
const token = process.env.WORKER_TOKEN;

const client = new ConnectorService(address, grpc.credentials.createInsecure());
const call = client.connect();

call.write({ register: { token, executionId, jobId, tool } });

call.on('data', (msg) => {
  if (msg.registerAck) {
    if (!msg.registerAck.accepted) {
      console.error('rejected:', msg.registerAck.reason);
      process.exit(2);
    }
    return;
  }
  if (!msg.execute) return;
  const mode = process.env.FAKE_CONNECTOR_MODE || 'ok';
  if (mode === 'error') {
    call.write({ done: { executionId, error: '模拟连接器错误' } });
  } else {
    const inputs = msg.execute.inputs || {};
    const target = inputs.target || inputs.repository || 'https://demo.internal';
    const findings = [
      {
        name: 'CVE-2026-0001 远程代码执行',
        severity: 'critical',
        host: target,
        cveId: ['CVE-2026-0001'],
        description: 'demo critical finding',
        solution: 'upgrade to fixed version',
        cvssScore: 9.8,
      },
      { name: 'LDAP 匿名绑定', severity: 'high', host: target, description: 'demo high finding' },
      { name: 'TLS 弱加密套件', severity: 'medium', host: target, description: 'demo medium finding' },
      { name: '目录信息泄露', severity: 'low', host: target, description: 'demo low finding' },
      { name: '服务 Banner', severity: 'info', host: target, description: 'demo info finding' },
    ];
    call.write({ result: { executionId, findings } });
    call.write({ done: { executionId, error: '' } });
  }
  setTimeout(() => {
    try {
      call.end();
      client.close();
    } catch {
      // ignore
    }
    process.exit(0);
  }, 80);
});

call.on('error', (error) => {
  console.error('fake connector stream error:', error.message);
  process.exit(1);
});

setTimeout(() => process.exit(3), 15000).unref();
