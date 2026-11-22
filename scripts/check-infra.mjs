import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const REQUIRED_KEYS = [
  'POSTGRES_IMAGE', 'REDIS_IMAGE', 'MINIO_IMAGE', 'MC_IMAGE',
  'POSTGRES_PORT', 'REDIS_PORT', 'MINIO_PORT', 'MINIO_CONSOLE_PORT',
  'POSTGRES_USER', 'POSTGRES_PASSWORD', 'POSTGRES_DB',
  'REDIS_KEY_PREFIX', 'MINIO_ROOT_USER', 'MINIO_ROOT_PASSWORD', 'S3_MEDIA_BUCKET',
  'COMPOSE_PROJECT_NAME',
];

// Exported so failure cases can be checked against temporary fixtures without
// touching the real infra files, mirroring verify-assets.mjs.
export async function checkInfra(projectRoot) {
  const report = [];
  let passed = 0;
  let skipped = 0;
  const pass = message => { report.push(`✔ ${message}`); passed += 1; };
  const skip = message => { report.push(`- ${message}`); skipped += 1; };

  const composePath = resolve(projectRoot, 'infra', 'docker-compose.yml');
  const compose = await readFile(composePath, 'utf8').catch(() => {
    throw new Error('缺少 infra/docker-compose.yml');
  });

  if (/^\t/m.test(compose)) throw new Error('compose 文件不应使用 Tab 缩进');
  const withoutComments = compose.replace(/^\s*#.*$/gm, '');
  for (const service of ['postgres', 'redis', 'minio', 'minio-init']) {
    if (!compose.includes(`\n  ${service}:`)) throw new Error(`compose 缺少服务：${service}`);
  }
  pass('compose 服务定义完整（postgres / redis / minio / minio-init）');
  if (/meilisearch/i.test(withoutComments)) throw new Error('compose 不应包含 meilisearch 服务（搜索服务在 S4 接入）');
  pass('Meilisearch 未提前引入（S4 边界）');
  if (/privileged:\s*true|network_mode:\s*host/.test(withoutComments)) throw new Error('compose 不应使用特权模式或 host 网络');
  pass('无特权模式或 host 网络配置');
  const imageRefs = [...compose.matchAll(/^\s+image:\s+\$\{[A-Z][A-Z0-9_]*\}\s*$/gm)];
  if (imageRefs.length !== 4) throw new Error(`compose 应有 4 处环境变量镜像引用，实际 ${imageRefs.length} 处`);
  pass('4 个服务的镜像均来自环境变量，未写死可变标签');

  const envExamplePath = resolve(projectRoot, 'infra', '.env.example');
  const exampleVars = parseEnvFile(await readFile(envExamplePath, 'utf8').catch(() => {
    throw new Error('缺少 infra/.env.example');
  }));
  const missingKeys = REQUIRED_KEYS.filter(key => !exampleVars.has(key));
  if (missingKeys.length) throw new Error(`.env.example 缺少必需变量：${missingKeys.join('、')}`);
  pass(`.env.example 含全部 ${REQUIRED_KEYS.length} 个必需变量且无空值、无重复`);

  const portKeys = ['POSTGRES_PORT', 'REDIS_PORT', 'MINIO_PORT', 'MINIO_CONSOLE_PORT'];
  const ports = portKeys.map(key => Number(exampleVars.get(key)));
  if (ports.some(port => !Number.isInteger(port) || port < 1 || port > 65535)) throw new Error('示例端口必须是 1—65535 的整数');
  if (new Set(ports).size !== ports.length) throw new Error('示例端口存在重复');
  pass('示例端口取值有效且互不重复');

  const refs = [...compose.matchAll(/\$\{([A-Z][A-Z0-9_]*)(?::-([^}]*))?\}/g)];
  const unresolved = [...new Set(refs.filter(match => match[2] === undefined && !exampleVars.has(match[1])).map(match => match[1]))];
  if (unresolved.length) throw new Error(`compose 引用了 .env.example 未定义的变量：${unresolved.join('、')}`);
  pass(`compose 引用的 ${new Set(refs.map(match => match[1])).size} 个变量均在示例中定义`);

  const initSql = await readFile(resolve(projectRoot, 'infra', 'postgres-init', '01-databases.sql'), 'utf8').catch(() => {
    throw new Error('缺少 infra/postgres-init/01-databases.sql');
  });
  if (!/CREATE\s+DATABASE/i.test(initSql)) throw new Error('初始化 SQL 未创建集成测试数据库');
  pass('初始化 SQL 在首次建卷时创建集成测试库');

  let envVars = null;
  try {
    envVars = parseEnvFile(await readFile(resolve(projectRoot, 'infra', '.env'), 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw new Error(`infra/.env 无法解析：${error.message}`);
  }
  if (envVars) {
    const missingLocal = REQUIRED_KEYS.filter(key => !envVars.has(key));
    if (missingLocal.length) throw new Error(`infra/.env 缺少必需变量：${missingLocal.join('、')}`);
    pass('已创建 infra/.env 且必需变量完整');
  } else {
    skip('尚未创建 infra/.env（复制 infra/.env.example 后修改）；跳过本地取值与 compose 配置校验');
  }

  let dockerValidated = false;
  if (envVars) {
    const probe = spawnSync('docker', ['--version'], { encoding: 'utf8' });
    if (probe.error || probe.status !== 0) {
      skip('未检测到 Docker CLI；跳过 docker compose config 校验（真实起停验证需容器环境）');
    } else {
      const validated = spawnSync('docker', ['compose', '-f', composePath, 'config', '--quiet'], { encoding: 'utf8', cwd: projectRoot });
      if (validated.status !== 0) {
        const reason = (validated.stderr || validated.stdout || '未知错误').trim().split(/\r?\n/).pop();
        throw new Error(`docker compose config 校验失败：${reason}`);
      }
      dockerValidated = true;
      pass('docker compose config 校验通过');
    }
  }

  return { report, passed, skipped, dockerValidated };
}

function parseEnvFile(text) {
  const vars = new Map();
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) throw new Error(`环境变量文件存在无法解析的行：${trimmed}`);
    const key = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim();
    if (!/^[A-Z][A-Z0-9_]*$/.test(key)) throw new Error(`环境变量存在非法变量名：${key}`);
    if (!value) throw new Error(`环境变量存在空值：${key}`);
    if (vars.has(key)) throw new Error(`环境变量重复定义：${key}`);
    vars.set(key, value);
  }
  return vars;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = await checkInfra(root);
    for (const line of result.report) console.log(line);
    const note = result.dockerValidated ? 'compose 配置已校验' : '容器级校验需在可用的 Docker 环境执行';
    console.log(`基础设施预检完成：${result.passed} 项通过、${result.skipped} 项因环境缺失跳过（${note}）。`);
  } catch (error) {
    console.error(`基础设施预检失败：${error.message}`);
    process.exitCode = 1;
  }
}
