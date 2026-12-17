const assert = require('node:assert/strict');
const { afterEach, test } = require('node:test');
process.env.GEMINI_API_KEY = 'test-gemini-key-not-real';
const { apiConfig } = require('../src/services/appConfig');
const {
  generateAssistantReply,
  generateAssistantReplyStream,
  buildAssistantParts,
  generateImage,
  generateInfographic,
  transcribeAudio,
} = require('../src/services/aiService');

const originalFetch = global.fetch;

afterEach(() => {
  global.fetch = originalFetch;
});

function geminiSuccess(text) {
  return new Response(JSON.stringify({
    candidates: [{ content: { parts: [{ text }] } }],
  }), { status: 200, headers: { 'content-type': 'application/json' } });
}

function overloaded() {
  return new Response(JSON.stringify({ error: { message: 'service temporarily overloaded' } }), {
    status: 503,
    headers: { 'content-type': 'application/json', 'retry-after': '0' },
  });
}

test('retries a temporary transcription outage and recovers', async () => {
  let attempts = 0;
  global.fetch = async () => (++attempts < 4 ? overloaded() : geminiSuccess('Transcripción válida'));
  const result = await transcribeAudio({ fileName: 'audio.wav', buffer: Buffer.from('audio de prueba'), mimeType: 'audio/wav' });
  assert.equal(attempts, 4);
  assert.equal(result.fallback, false);
  assert.equal(result.text, 'Transcripción válida');
});

test('rejects a persistent Gemini outage instead of returning a simulated answer', async () => {
  let attempts = 0;
  global.fetch = async () => { attempts += 1; return overloaded(); };
  await assert.rejects(
    () => generateAssistantReply('Explícame el material'),
    (error) => error.status === 503 && /503/.test(error.message),
  );
  assert.equal(attempts, 4);
});

test('uses exponential backoff for three retries after a 503', async () => {
  const originalSetTimeout = global.setTimeout;
  const delays = [];
  let attempts = 0;
  global.setTimeout = (callback, delay, ...args) => {
    delays.push(delay);
    queueMicrotask(() => callback(...args));
    return 0;
  };
  global.fetch = async () => {
    attempts += 1;
    return attempts < 4 ? new Response('UNAVAILABLE', { status: 503 }) : geminiSuccess('Recuperado');
  };

  try {
    const result = await generateAssistantReply('Reintenta con backoff');
    assert.equal(result.content, 'Recuperado');
    assert.equal(attempts, 4);
    assert.deepEqual(delays, [1000, 2000, 4000]);
  } finally {
    global.setTimeout = originalSetTimeout;
  }
});

test('retries temporary network errors instead of failing on the first disconnect', async () => {
  let attempts = 0;
  global.fetch = async () => {
    attempts += 1;
    if (attempts < 2) throw new TypeError('fetch failed');
    return geminiSuccess('Respuesta tras reconectar');
  };
  const result = await generateAssistantReply('Explícame el tema');
  assert.equal(attempts, 2);
  assert.equal(result.content, 'Respuesta tras reconectar');
});

test('passes PDF, image, and audio bytes to Gemini as inline data', () => {
  const parts = buildAssistantParts('Analiza estos archivos', '', [
    { mimeType: 'application/pdf', data: 'YWJj' },
    { mimeType: 'image/png', data: 'ZGVm' },
    { mimeType: 'audio/wav', data: 'Z2hp' },
  ]);
  assert.deepEqual(parts.slice(1), [
    { inline_data: { mime_type: 'application/pdf', data: 'YWJj' } },
    { inline_data: { mime_type: 'image/png', data: 'ZGVm' } },
    { inline_data: { mime_type: 'audio/wav', data: 'Z2hp' } },
  ]);
});

test('rejects malformed or unsupported assistant attachments as client errors', () => {
  assert.throws(
    () => buildAssistantParts('Analiza', '', [{ mimeType: 'application/pdf', data: 'not-base64!' }]),
    (error) => error.status === 400,
  );
  assert.throws(
    () => buildAssistantParts('Analiza', '', [{ mimeType: 'application/octet-stream', data: 'YWJj' }]),
    (error) => error.status === 400,
  );
  assert.throws(
    () => buildAssistantParts('Analiza', '', [{
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      data: 'YWJj',
    }]),
    (error) => error.status === 400 && /DOCX/.test(error.message),
  );
});

test('uses the fast Gemini model and a 20-second request timeout by default', async () => {
  const originalTimeout = AbortSignal.timeout;
  const timeoutValues = [];
  let endpoint;
  AbortSignal.timeout = (milliseconds) => {
    timeoutValues.push(milliseconds);
    return originalTimeout.call(AbortSignal, milliseconds);
  };
  global.fetch = async (url) => {
    endpoint = String(url);
    return geminiSuccess('Respuesta dentro del límite');
  };

  try {
    const result = await generateAssistantReply('Explica el tema');
    assert.equal(result.content, 'Respuesta dentro del límite');
    assert.equal(apiConfig.gemini.model, 'gemini-2.5-flash');
    assert.match(endpoint, /models\/gemini-2\.5-flash:generateContent/);
    assert.deepEqual(timeoutValues, [20_000]);
  } finally {
    AbortSignal.timeout = originalTimeout;
  }
});

test('extracts DOCX text instead of forwarding its compressed file to Gemini', () => {
  const fileName = Buffer.from('word/document.xml');
  const xml = Buffer.from('<w:document><w:body><w:p><w:r><w:t>Hola &amp; mundo</w:t></w:r></w:p></w:body></w:document>');
  const localHeader = Buffer.alloc(30);
  localHeader.writeUInt32LE(0x04034b50, 0);
  localHeader.writeUInt16LE(20, 4);
  localHeader.writeUInt16LE(0, 8);
  localHeader.writeUInt32LE(xml.length, 18);
  localHeader.writeUInt32LE(xml.length, 22);
  localHeader.writeUInt16LE(fileName.length, 26);
  const centralHeader = Buffer.alloc(46);
  centralHeader.writeUInt32LE(0x02014b50, 0);
  centralHeader.writeUInt16LE(20, 4);
  centralHeader.writeUInt16LE(20, 6);
  centralHeader.writeUInt32LE(xml.length, 24);
  centralHeader.writeUInt32LE(xml.length, 20);
  centralHeader.writeUInt32LE(xml.length, 24);
  centralHeader.writeUInt16LE(fileName.length, 28);
  const localEntry = Buffer.concat([localHeader, fileName, xml]);
  const centralEntry = Buffer.concat([centralHeader, fileName]);
  const endRecord = Buffer.alloc(22);
  endRecord.writeUInt32LE(0x06054b50, 0);
  endRecord.writeUInt16LE(1, 8);
  endRecord.writeUInt16LE(1, 10);
  endRecord.writeUInt32LE(centralEntry.length, 12);
  endRecord.writeUInt32LE(localEntry.length, 16);
  const docx = Buffer.concat([localEntry, centralEntry, endRecord]).toString('base64');
  const parts = buildAssistantParts('Analiza el documento', '', [{
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    data: docx,
  }]);

  assert.deepEqual(parts[1], { text: 'Texto extraído del archivo DOCX:\nHola & mundo' });
});

test('streams Gemini text chunks without trimming their whitespace', async () => {
  const chunks = [
    { candidates: [{ content: { parts: [{ text: 'Hola' }] } }] },
    { candidates: [{ content: { parts: [{ text: ' mundo.' }] } }] },
  ];
  const body = chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join('');
  let endpoint;
  global.fetch = async (url) => {
    endpoint = String(url);
    return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
  };
  const received = [];
  const result = await generateAssistantReplyStream('Saluda', '', [], async (text) => received.push(text));
  assert.match(endpoint, /:streamGenerateContent\?alt=sse&key=/);
  assert.deepEqual(received, ['Hola', ' mundo.']);
  assert.equal(result.content, 'Hola mundo.');
});

test('retries a transient Gemini error before opening the text stream', async () => {
  const chunk = { candidates: [{ content: { parts: [{ text: 'Recuperado.' }] } }] };
  let attempts = 0;
  global.fetch = async () => {
    attempts += 1;
    if (attempts === 1) return overloaded();
    return new Response(`data: ${JSON.stringify(chunk)}\n\n`, {
      headers: { 'content-type': 'text/event-stream' },
    });
  };
  const result = await generateAssistantReplyStream('Reintenta', '', [], async () => {});
  assert.equal(attempts, 2);
  assert.equal(result.content, 'Recuperado.');
});

test('retries an UNAVAILABLE error in a stream event before sending text', async () => {
  const chunk = { candidates: [{ content: { parts: [{ text: 'Recuperado.' }] } }] };
  let attempts = 0;
  global.fetch = async () => {
    attempts += 1;
    if (attempts === 1) {
      return new Response('data: {"error":{"code":503,"status":"UNAVAILABLE"}}\n\n', {
        headers: { 'content-type': 'text/event-stream' },
      });
    }
    return new Response(`data: ${JSON.stringify(chunk)}\n\n`, {
      headers: { 'content-type': 'text/event-stream' },
    });
  };
  const received = [];
  const result = await generateAssistantReplyStream('Reintenta el evento', '', [], async (text) => received.push(text));
  assert.equal(attempts, 2);
  assert.deepEqual(received, ['Recuperado.']);
  assert.equal(result.content, 'Recuperado.');
});

test('returns generated image bytes from Gemini', async () => {
  let requestBody;
  global.fetch = async (_url, options) => {
    requestBody = JSON.parse(options.body);
    return new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: 'aW1hZ2U=' } }] } }],
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const result = await generateImage('Una célula vegetal para estudiar');
  assert.equal(result.mimeType, 'image/png');
  assert.equal(result.data, 'aW1hZ2U=');
  assert.deepEqual(requestBody.generationConfig.responseModalities, ['TEXT', 'IMAGE']);
});

test('generates a validated Mermaid infographic with the text model', async () => {
  let requestBody;
  global.fetch = async (_url, options) => {
    requestBody = JSON.parse(options.body);
    return geminiSuccess('flowchart TD\n  A[Inicio] --> B[Concepto]\n  B --> C[Resultado]');
  };
  const result = await generateInfographic('Mapa mental sobre fotosíntesis');
  assert.equal(result.format, 'mermaid');
  assert.match(result.mermaid, /^flowchart TD/);
  assert.equal(requestBody.generationConfig, undefined);
  assert.match(requestBody.contents[0].parts[0].text, /único diagrama Mermaid/i);
});

test('retries infographic generation after a Gemini 503', async () => {
  let attempts = 0;
  global.fetch = async () => {
    attempts += 1;
    return attempts === 1
      ? overloaded()
      : geminiSuccess('flowchart TD\n  A[Inicio] --> B[Concepto]');
  };
  const result = await generateInfographic('Mapa conceptual de biología');
  assert.equal(attempts, 2);
  assert.match(result.mermaid, /^flowchart TD/);
});

test('rejects non-Mermaid infographic responses', async () => {
  global.fetch = async () => geminiSuccess('No puedo generar ese contenido.');
  await assert.rejects(() => generateInfographic('Mapa inválido'), /diagrama Mermaid válido/i);
});
