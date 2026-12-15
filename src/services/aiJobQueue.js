const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { apiConfig } = require('./appConfig');
const { saveBinaryFile, saveTextFile } = require('./storageService');
const { generateImage, generateInfographic } = require('./aiService');

const JOBS_FILE = path.join(apiConfig.storage.jobsDir, 'ai-jobs.json');
const ACTIVE_STATUSES = new Set(['queued', 'processing']);
const MAX_ACTIVE_PER_USER = 2;
const MAX_ACTIVE_JOBS = 20;
const JOB_RETENTION_MS = 60 * 60 * 1000;

function readJobs() {
  try {
    const stored = JSON.parse(fs.readFileSync(JOBS_FILE, 'utf8'));
    return Array.isArray(stored) ? stored : [];
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw new Error('No se pudo leer la cola persistente de tareas de IA.');
  }
}

function persistJobs() {
  fs.mkdirSync(path.dirname(JOBS_FILE), { recursive: true });
  const temporary = `${JOBS_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify([...jobs.values()], null, 2), { mode: 0o600 });
  fs.renameSync(temporary, JOBS_FILE);
}

const jobs = new Map(readJobs().map((job) => [job.id, job]));

function activeCount(userId) {
  return Array.from(jobs.values()).filter((job) =>
    ACTIVE_STATUSES.has(job.status) && (!userId || job.userId === userId),
  ).length;
}

function publicJob(job) {
  const { userId, ...visible } = job;
  return visible;
}

async function processJob(job) {
  job.status = 'processing';
  job.progress = 10;
  job.message = 'Gemini está procesando la solicitud.';
  persistJobs();

  try {
    if (job.type === 'infographic') {
      const result = await generateInfographic(job.prompt);
      const savedFile = await saveTextFile({
        userId: job.userId,
        fileName: `Mapa-${job.id}.mmd`,
        content: result.mermaid,
        folder: 'uploads',
      });
      job.result = { ...result, savedFile };
    } else {
      const image = await generateImage(job.prompt);
      const savedFile = await saveBinaryFile({
        userId: job.userId,
        fileName: `PILAR-imagen-${job.id}.${image.mimeType === 'image/jpeg' ? 'jpg' : image.mimeType === 'image/webp' ? 'webp' : 'png'}`,
        buffer: Buffer.from(image.data, 'base64'),
        mimeType: image.mimeType,
        folder: 'uploads',
      });
      job.result = { savedFile, mimeType: image.mimeType };
    }
    job.status = 'completed';
    job.progress = 100;
    job.message = 'Completado.';
  } catch (error) {
    job.status = 'failed';
    job.progress = 100;
    job.error = error.message || 'No se pudo completar la tarea de IA.';
    job.quotaExceeded = Boolean(error.status === 429 || /429|quota/i.test(error.message || ''));
    job.message = 'La tarea de IA falló.';
    console.error(`[PILAR][ai-job] ${job.id}: ${job.error}`);
  }
  job.completedAt = new Date().toISOString();
  persistJobs();
}

function createAiJob({ userId, type, prompt }) {
  if (!['infographic', 'image'].includes(type)) throw new Error('Tipo de tarea de IA no válido.');
  if (activeCount(userId) >= MAX_ACTIVE_PER_USER || activeCount() >= MAX_ACTIVE_JOBS) {
    throw new Error('La cola de IA está llena. Espera a que termine una tarea activa.');
  }
  const now = Date.now();
  for (const [id, job] of jobs) {
    if (!ACTIVE_STATUSES.has(job.status) && now - Date.parse(job.completedAt || job.createdAt) > JOB_RETENTION_MS) {
      jobs.delete(id);
    }
  }
  const job = {
    id: crypto.randomUUID(),
    userId,
    type,
    status: 'queued',
    prompt,
    progress: 0,
    message: 'Tarea agregada a la cola.',
    createdAt: new Date().toISOString(),
  };
  jobs.set(job.id, job);
  persistJobs();
  setImmediate(() => processJob(job));
  return publicJob(job);
}

function getAiJob(userId, id) {
  const job = jobs.get(id);
  return job?.userId === userId ? publicJob(job) : null;
}

function resumeOutstandingJobs() {
  let changed = false;
  for (const job of jobs.values()) {
    if (!ACTIVE_STATUSES.has(job.status)) continue;
    job.status = 'queued';
    job.progress = 0;
    job.message = 'Tarea reanudada después de reiniciar el servidor.';
    job.error = null;
    changed = true;
    setImmediate(() => processJob(job));
  }
  if (changed) persistJobs();
}

module.exports = { createAiJob, getAiJob, activeCount, resumeOutstandingJobs };
