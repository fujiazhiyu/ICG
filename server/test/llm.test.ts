// 集成测试：用本地假服务模拟 7 个 LLM 渠道，校验每个渠道的 URL、鉴权头与请求体参数是否符合官方接口约定，
// 并验证不支持的参数被拒（400）时的降级、非流式 JSON Schema、SigV4 签名、Bedrock InvokeModel 事件流解析。
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { z } from 'zod';
import { EventStreamCodec } from '@smithy/eventstream-codec';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ifs-llm-'));
type Call = { method: string; url: string; body: Record<string, any>; headers: http.IncomingHttpHeaders };
let calls: Call[] = [];
let server: http.Server;
let base = '';
/** 按路径决定返回：返回 400 的谓词 */
let reject400: ((c: Call) => boolean) | null = null;

const ANSWER = { ok: true, reply: '你好，连接正常' };
const Schema = z.object({ ok: z.boolean(), reply: z.string() });

const utf8 = new TextEncoder();
const codec = new EventStreamCodec((b) => new TextDecoder().decode(b), (s) => utf8.encode(s));

function anthropicEvents(model: string, text: string) {
  return [
    { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: text.slice(0, 10) } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: text.slice(10) } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 20 } },
    { type: 'message_stop' },
  ];
}

before(async () => {
  server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const raw = Buffer.concat(chunks).toString('utf8');
    const call: Call = { method: req.method!, url: req.url!, body: raw ? JSON.parse(raw) : {}, headers: req.headers };
    calls.push(call);
    const u = req.url!.split('?')[0];
    if (reject400?.(call)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: { message: 'unsupported parameter', type: 'invalid_request_error' } }));
    }
    // OpenAI 兼容模型列表
    if (u.endsWith('/models') && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ object: 'list', data: [{ id: 'gpt-5.5', object: 'model' }, { id: 'claude-opus-4-6', object: 'model' }] }));
    }
    // OpenAI 兼容 Chat Completions
    if (u.endsWith('/chat/completions')) {
      const text = JSON.stringify(ANSWER);
      if (call.body.stream === false) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ model: call.body.model, choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }] }));
      }
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(`data: ${JSON.stringify({ model: call.body.model, choices: [{ delta: { reasoning_content: '先想一想' } }] })}\n\n`);
      for (let i = 0; i < text.length; i += 8) res.write(`data: ${JSON.stringify({ model: call.body.model, choices: [{ delta: { content: text.slice(i, i + 8) } }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ model: call.body.model, choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 1, completion_tokens: 1 } })}\n\n`);
      return res.end('data: [DONE]\n\n');
    }
    // Anthropic Messages（官方 / Mantle / 格子）
    if (u.endsWith('/v1/messages')) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      for (const ev of anthropicEvents(call.body.model, JSON.stringify(ANSWER))) res.write(`event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`);
      return res.end();
    }
    // Bedrock Runtime InvokeModel（AWS 二进制事件流，chunk.bytes 为 Base64 的 Anthropic 事件）
    const m = u.match(/\/model\/([^/]+)\/invoke-with-response-stream$/);
    if (m) {
      res.writeHead(200, { 'Content-Type': 'application/vnd.amazon.eventstream' });
      for (const ev of anthropicEvents(decodeURIComponent(m[1]), JSON.stringify(ANSWER))) {
        const payload = utf8.encode(JSON.stringify({ bytes: Buffer.from(JSON.stringify(ev)).toString('base64') }));
        res.write(
          codec.encode({
            headers: {
              ':event-type': { type: 'string', value: 'chunk' },
              ':content-type': { type: 'string', value: 'application/json' },
              ':message-type': { type: 'string', value: 'event' },
            },
            body: payload,
          }),
        );
      }
      return res.end();
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { message: 'not found ' + u } }));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  Object.assign(process.env, {
    DATA_DIR: path.join(tmp, 'data'),
    LLM_PROVIDER: '',
    LLM_CHANNEL: '',
    ARK_API_KEY: 'k-ark',
    ARK_BASE_URL: `${base}/ark/api/v3`,
    DEEPSEEK_API_KEY: 'k-deepseek',
    DEEPSEEK_BASE_URL: `${base}/deepseek`,
    MOONSHOT_API_KEY: 'k-moonshot',
    MOONSHOT_BASE_URL: `${base}/moonshot/v1`,
    ANTHROPIC_API_KEY: 'k-anthropic',
    ANTHROPIC_BASE_URL: `${base}/anthropic`,
    GEZI_API_KEY: 'sk-gezi',
    GEZI_BASE_URL: `${base}/gezi/v1`,
    GEZI_ANTHROPIC_BASE_URL: `${base}/gezi`,
    AWS_BEARER_TOKEN_BEDROCK: 'k-bedrock',
    AWS_ACCESS_KEY_ID: '',
    AWS_SECRET_ACCESS_KEY: '',
    AWS_SESSION_TOKEN: '',
    AWS_REGION: '',
    AWS_PROFILE: '',
  });
  const { saveStored } = await import('../src/config');
  saveStored({
    bedrockMantleRegion: 'us-east-1',
    bedrockRuntimeRegion: 'us-west-2',
    llmEndpoints: {
      'bedrock-mantle': { 'openai-chat': `${base}/mantle-{region}/openai/v1`, 'anthropic-messages': `${base}/mantle-{region}/anthropic` },
      'bedrock-runtime': { 'openai-chat': `${base}/runtime-{region}/openai/v1`, 'bedrock-invoke': `${base}/runtime-{region}` },
    },
  });
});

after(() => {
  server?.close();
});

async function ask(channel: string, model: string, extra: Record<string, unknown> = {}) {
  const { saveStored } = await import('../src/config');
  const { llmJson } = await import('../src/llm');
  saveStored({ llmModels: { [channel]: { model, ...extra } } } as never);
  calls = [];
  const r = await llmJson({ name: 'ping', system: '你是连通性测试助手。', user: '请回复', schema: Schema, effort: 'medium', channel: channel as never });
  assert.deepEqual(r.data, ANSWER);
  return r;
}

const only = () => {
  assert.equal(calls.length, 1, `应只发一次请求，实际 ${calls.map((c) => c.url).join(', ')}`);
  return calls[0];
};

test('方舟 · Kimi K3.1 Pro：json_schema + reasoning_effort，不传 thinking/temperature', async () => {
  const r = await ask('ark', 'kimi-k3-1-pro-261024');
  const c = only();
  assert.equal(c.url, '/ark/api/v3/chat/completions');
  assert.equal(c.headers.authorization, 'Bearer k-ark');
  assert.equal(c.body.model, 'kimi-k3-1-pro-261024');
  assert.equal(c.body.stream, true);
  assert.equal(c.body.response_format.type, 'json_schema');
  assert.equal(c.body.response_format.json_schema.strict, true);
  assert.equal(c.body.reasoning_effort, 'low'); // medium → low（方舟 Kimi：low/medium 均映射为 low）
  assert.equal(typeof c.body.max_tokens, 'number');
  for (const k of ['thinking', 'temperature', 'top_p', 'presence_penalty', 'max_completion_tokens']) assert.equal(c.body[k], undefined, k);
  assert.equal(r.provider, 'ark');
});

test('方舟 · DeepSeek V4.1 Flash：max_tokens 含思维链，预算 65536', async () => {
  await ask('ark', 'deepseek-v4-1-flash-261017');
  const c = only();
  assert.equal(c.body.model, 'deepseek-v4-1-flash-261017');
  assert.equal(c.body.max_tokens, 65536);
  assert.equal(c.body.reasoning_effort, 'low');
});

test('方舟 · Doubao：medium → reasoning_effort=low', async () => {
  await ask('ark', 'doubao-seed-2-1-pro-260915');
  assert.equal(only().body.reasoning_effort, 'low');
});

test('DeepSeek 官方：json_object + 提示词附 JSON Schema（含 json 字样）', async () => {
  await ask('deepseek', 'deepseek-flash');
  const c = only();
  assert.equal(c.url, '/deepseek/chat/completions');
  assert.equal(c.headers.authorization, 'Bearer k-deepseek');
  assert.equal(c.body.model, 'deepseek-flash');
  assert.deepEqual(c.body.response_format, { type: 'json_object' });
  assert.equal(c.body.reasoning_effort, 'low');
  assert.equal(c.body.thinking, undefined);
  assert.equal(c.body.max_tokens, 65536);
  assert.match(c.body.messages[0].content, /JSON Schema/);
  assert.match(c.body.messages[0].content, /"reply"/);
});

test('Kimi 官方 K3.1 Pro：max_completion_tokens（max_tokens 已弃用）+ json_schema', async () => {
  await ask('moonshot', 'kimi-k3.1-pro');
  const c = only();
  assert.equal(c.url, '/moonshot/v1/chat/completions');
  assert.equal(c.headers.authorization, 'Bearer k-moonshot');
  assert.equal(c.body.max_completion_tokens, 65536);
  assert.equal(c.body.max_tokens, undefined);
  assert.equal(c.body.reasoning_effort, 'low');
  assert.equal(c.body.response_format.type, 'json_schema');
  assert.equal(c.body.thinking, undefined);
});

test('Kimi 官方 K2.6：不支持 reasoning_effort，用 json_object', async () => {
  await ask('moonshot', 'kimi-k2.6');
  const c = only();
  assert.equal(c.body.reasoning_effort, undefined);
  assert.deepEqual(c.body.response_format, { type: 'json_object' });
});

test('参数被拒（400）时逐级降级：json_schema → json_object（去掉 reasoning_effort，Schema 写进提示词）', async () => {
  reject400 = (c) => c.url.endsWith('/chat/completions') && c.body.response_format?.type === 'json_schema';
  try {
    await ask('gezi', 'some-custom-model', { protocol: 'openai-chat' });
  } finally {
    reject400 = null;
  }
  assert.equal(calls.length, 2);
  assert.equal(calls[0].body.response_format.type, 'json_schema');
  assert.equal(calls[0].body.reasoning_effort, 'medium');
  assert.deepEqual(calls[1].body.response_format, { type: 'json_object' });
  assert.equal(calls[1].body.reasoning_effort, undefined);
  assert.match(calls[1].body.messages[0].content, /JSON Schema/);
});

test('Bedrock Mantle · GPT-6 Sol：/openai/v1 路径、非流式 JSON Schema、max_completion_tokens、Bearer Bedrock API Key', async () => {
  await ask('bedrock-mantle', 'openai.gpt-6-sol');
  const c = only();
  assert.equal(c.url, '/mantle-us-east-1/openai/v1/chat/completions');
  assert.equal(c.headers.authorization, 'Bearer k-bedrock');
  assert.equal(c.body.model, 'openai.gpt-6-sol');
  assert.equal(c.body.stream, false); // GPT-6 Sol 的 JSON Schema 仅支持非流式
  assert.equal(c.body.response_format.json_schema.strict, true);
  assert.equal(c.body.max_completion_tokens, 65536);
  assert.equal(c.body.reasoning_effort, 'medium');
});

test('Bedrock Mantle · GPT-6.1 Sol：JSON Schema 支持流式', async () => {
  await ask('bedrock-mantle', 'openai.gpt-6.1-sol');
  assert.equal(only().body.stream, true);
});

test('Bedrock Runtime · GPT-6.2 Sol：全局推理配置文件 ID + /openai/v1，区域替换', async () => {
  await ask('bedrock-runtime', 'global.openai.gpt-6.2-sol');
  const c = only();
  assert.equal(c.url, '/runtime-us-west-2/openai/v1/chat/completions');
  assert.equal(c.body.model, 'global.openai.gpt-6.2-sol');
});

test('Bedrock 自定义模型（非预置）：默认用 max_completion_tokens', async () => {
  await ask('bedrock-mantle', 'openai.gpt-oss-120b', { protocol: 'openai-chat', endpoint: `${base}/mantle-custom/v1` });
  const c = only();
  assert.equal(c.url, '/mantle-custom/v1/chat/completions'); // 模型级 Endpoint 覆盖
  assert.equal(c.body.max_completion_tokens, 65536);
  assert.equal(c.body.max_tokens, undefined);
});

test('Bedrock（AK/SK）：OpenAI 兼容端点使用 SigV4 签名，服务名 bedrock-mantle / bedrock', async () => {
  const { saveStored } = await import('../src/config');
  process.env.AWS_BEARER_TOKEN_BEDROCK = '';
  saveStored({ awsAccessKeyId: 'AKIDEXAMPLE', awsSecretAccessKey: 'secret', awsSessionToken: 'tok' });
  try {
    await ask('bedrock-mantle', 'openai.gpt-6-luna');
    let c = only();
    assert.match(String(c.headers.authorization), /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/\d{8}\/us-east-1\/bedrock-mantle\/aws4_request/);
    assert.equal(c.headers['x-amz-security-token'], 'tok');
    await ask('bedrock-runtime', 'us.openai.gpt-6.1-terra');
    c = only();
    assert.match(String(c.headers.authorization), /\/us-west-2\/bedrock\/aws4_request/);
    // Claude on Runtime（官方 SDK 签名）
    await ask('bedrock-runtime', 'global.anthropic.claude-sonnet-5-5');
    c = only();
    assert.match(String(c.headers.authorization), /\/us-west-2\/bedrock\/aws4_request/);
  } finally {
    process.env.AWS_BEARER_TOKEN_BEDROCK = 'k-bedrock';
    saveStored({ clearKeys: ['awsAccessKeyId', 'awsSecretAccessKey', 'awsSessionToken'] });
  }
});

test('Bedrock Mantle · Claude Opus 5.5：/anthropic/v1/messages，output_config.format，不带 fallbacks', async () => {
  await ask('bedrock-mantle', 'anthropic.claude-opus-5-5');
  const c = only();
  assert.equal(c.url.split('?')[0], '/mantle-us-east-1/anthropic/v1/messages');
  assert.equal(c.headers.authorization, 'Bearer k-bedrock');
  assert.equal(c.body.model, 'anthropic.claude-opus-5-5');
  assert.equal(c.body.output_config.format.type, 'json_schema');
  assert.equal(c.body.output_config.effort, 'medium');
  assert.equal(c.body.fallbacks, undefined);
  assert.equal(c.headers['anthropic-beta'], undefined);
});

test('Bedrock Runtime · Claude Opus 5.5：InvokeModel 流式，anthropic_version 在请求体，事件流解析', async () => {
  const r = await ask('bedrock-runtime', 'global.anthropic.claude-opus-5-5');
  const c = only();
  assert.equal(c.url, '/runtime-us-west-2/model/global.anthropic.claude-opus-5-5/invoke-with-response-stream');
  assert.equal(c.headers.authorization, 'Bearer k-bedrock');
  assert.equal(c.body.model, undefined); // 模型在路径中
  assert.equal(c.body.stream, undefined);
  assert.ok(c.body.anthropic_version);
  assert.equal(c.body.output_config.format.type, 'json_schema');
  assert.equal(r.model, 'global.anthropic.claude-opus-5-5');
});

test('Anthropic 官方 · Opus 5.5：服务端 fallbacks（beta 头 + fallbacks=default）', async () => {
  await ask('anthropic', 'claude-opus-5-5');
  const c = only();
  assert.equal(c.url.split('?')[0], '/anthropic/v1/messages');
  assert.match(String(c.headers['anthropic-beta']), /server-side-fallback-2026-07-01/);
  assert.equal(c.body.fallbacks, 'default');
  assert.equal(c.body.output_config.format.type, 'json_schema');
});

test('Anthropic 官方 · Haiku 5.5：不带 fallbacks', async () => {
  await ask('anthropic', 'claude-haiku-5-5');
  const c = only();
  assert.equal(c.url, '/anthropic/v1/messages');
  assert.equal(c.body.fallbacks, undefined);
});

test('格子 · Claude：Anthropic 原生接口（Base URL 不带 /v1），Authorization: Bearer sk-…，不泄露其他 Key', async () => {
  await ask('gezi', 'claude-opus-4-6');
  const c = only();
  assert.equal(c.url, '/gezi/v1/messages');
  assert.equal(c.headers.authorization, 'Bearer sk-gezi');
  assert.equal(c.headers['x-api-key'], undefined);
  assert.equal(c.body.fallbacks, undefined);
});

test('格子 · GPT：OpenAI 兼容接口带 /v1', async () => {
  await ask('gezi', 'gpt-5.5');
  const c = only();
  assert.equal(c.url, '/gezi/v1/chat/completions');
  assert.equal(c.headers.authorization, 'Bearer sk-gezi');
});

test('Claude 不支持 output_config.format 时（400）改为提示词约束重试', async () => {
  reject400 = (c) => c.url.includes('/v1/messages') && !!c.body.output_config?.format;
  try {
    await ask('gezi', 'claude-sonnet-4-6');
  } finally {
    reject400 = null;
  }
  assert.ok(calls.length >= 2);
  const last = calls[calls.length - 1];
  assert.equal(last.body.output_config?.format, undefined);
  assert.match(JSON.stringify(last.body.system), /JSON Schema/);
});

test('拉取模型列表：格子 /v1/models，Bedrock Mantle /v1/models；按 ID 推断协议', async () => {
  const { listChannelModels } = await import('../src/llm');
  calls = [];
  const gezi = await listChannelModels('gezi');
  assert.equal(calls[0].url, '/gezi/v1/models');
  assert.deepEqual(gezi.find((m) => m.id === 'claude-opus-4-6')?.protocol, 'anthropic-messages');
  assert.deepEqual(gezi.find((m) => m.id === 'gpt-5.5')?.protocol, 'openai-chat');
  calls = [];
  await listChannelModels('bedrock-mantle');
  assert.equal(calls[0].url, '/mantle-us-east-1/v1/models');
  await assert.rejects(listChannelModels('bedrock-runtime'), /不提供在线模型列表/);
});

test('设置：按渠道记住模型、自定义 Endpoint、清除密钥；公开设置不含明文密钥', async () => {
  const { saveStored, publicSettings } = await import('../src/config');
  saveStored({ llmChannel: 'deepseek', llmModels: { deepseek: { model: 'deepseek-v4-pro', endpoint: `${base}/ds-proxy/` } }, geziApiKey: 'sk-new' });
  const p = await publicSettings();
  assert.equal(p.llm.mode, 'deepseek');
  assert.equal(p.llm.channel, 'deepseek');
  assert.equal(p.llm.model, 'deepseek-v4-pro');
  assert.equal(p.llm.channels.deepseek.choice.endpoint, `${base}/ds-proxy`);
  assert.equal(p.llm.channels['bedrock-mantle'].endpoints['openai-chat'], `${base}/mantle-us-east-1/openai/v1`);
  assert.equal(p.llm.keys.geziApiKey, true);
  assert.ok(!JSON.stringify(p).includes('sk-new'));
  assert.ok(!JSON.stringify(p).includes('k-bedrock'));
  saveStored({ clearKeys: ['geziApiKey'] });
  // 环境变量里的 Key 仍然生效
  assert.equal((await publicSettings()).llm.keys.geziApiKey, true);
  // 模型级 Endpoint 覆盖生效
  const { resolveTarget } = await import('../src/llm');
  assert.equal(resolveTarget('deepseek')!.baseUrl, `${base}/ds-proxy`);
  saveStored({ llmChannel: 'auto', llmModels: { deepseek: { model: '' } } });
  assert.equal((await publicSettings()).llm.channel, 'ark'); // 自动模式：第一个有凭证的渠道
});
