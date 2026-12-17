const fs = require('fs');
const path = require('path');
const { apiConfig } = require('./appConfig');
const metadataLocks = new Map();
const fileSystem = fs.promises;

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function resolveUserDir(userId) {
  if (!/^[0-9a-f-]{36}$/i.test(String(userId || ''))) throw new Error('Cuenta no válida.');
  return path.join(apiConfig.storage.baseDir, 'users', userId);
}

function resolveFolder(userId, folder) {
  if (!['pdfs', 'uploads'].includes(folder)) throw new Error('Carpeta de almacenamiento no válida.');
  return path.join(resolveUserDir(userId), folder);
}

function metadataPath(userId, folder) {
  const targetDir = resolveFolder(userId, folder);
  return path.join(targetDir, '.pilar-metadata.json');
}

async function readMetadata(userId, folder) {
  try {
    return JSON.parse(await fileSystem.readFile(metadataPath(userId, folder), 'utf8'));
  } catch {
    return {};
  }
}

async function updateMetadata(userId, folder, update) {
  const filePath = metadataPath(userId, folder);
  const previous = metadataLocks.get(filePath) || Promise.resolve();
  const operation = previous.catch(() => {}).then(async () => {
    const metadata = await readMetadata(userId, folder);
    update(metadata);
    const temporaryPath = `${filePath}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
    await fileSystem.writeFile(temporaryPath, JSON.stringify(metadata, null, 2), 'utf8');
    await fileSystem.rename(temporaryPath, filePath);
  });
  metadataLocks.set(filePath, operation);
  try {
    await operation;
  } finally {
    if (metadataLocks.get(filePath) === operation) metadataLocks.delete(filePath);
  }
}

async function saveBinaryFile({ userId, fileName, buffer, mimeType = 'application/octet-stream', folder = 'uploads' }) {
  const targetDir = resolveFolder(userId, folder);
  ensureDir(targetDir);

  const safeName = path.basename(fileName).replace(/[\\/:*?"<>|]/g, '_');
  const fullPath = path.join(targetDir, safeName);
  await fileSystem.writeFile(fullPath, buffer);
  await updateMetadata(userId, folder, (metadata) => {
    metadata[safeName] = { mimeType, originalName: fileName };
  });

  const savedFile = {
    fileName: safeName,
    relativePath: `/storage/${userId}/${folder}/${encodeURIComponent(safeName)}`,
    folder,
  };
  Object.defineProperty(savedFile, 'fullPath', { value: fullPath, enumerable: false });
  return savedFile;
}

async function listFiles({ userId, folder = 'uploads' }) {
  const targetDir = resolveFolder(userId, folder);
  ensureDir(targetDir);
  const [metadata, entries] = await Promise.all([
    readMetadata(userId, folder),
    fileSystem.readdir(targetDir, { withFileTypes: true }),
  ]);
  const files = await Promise.all(entries
    .filter((entry) => entry.isFile() && entry.name !== '.pilar-metadata.json')
    .map(async (entry) => {
      const stats = await fileSystem.stat(path.join(targetDir, entry.name));
      return {
        fileName: entry.name,
        originalName: metadata[entry.name]?.originalName || entry.name,
        mimeType: metadata[entry.name]?.mimeType || 'application/octet-stream',
        size: stats.size,
        modifiedAt: stats.mtime.toISOString(),
        relativePath: `/storage/${userId}/${folder}/${encodeURIComponent(entry.name)}`,
        folder,
      };
    }));
  return files.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
}

async function deleteFile({ userId, folder = 'uploads', fileName }) {
  const targetDir = resolveFolder(userId, folder);
  const safeName = path.basename(fileName);
  const fullPath = path.join(targetDir, safeName);

  try {
    await fileSystem.unlink(fullPath);
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }

  await updateMetadata(userId, folder, (metadata) => {
    delete metadata[safeName];
  });
  return true;
}

async function saveTextFile({ userId, fileName, content, folder = 'uploads' }) {
  return saveBinaryFile({
    userId,
    fileName,
    buffer: Buffer.from(content || '', 'utf8'),
    mimeType: 'text/plain',
    folder,
  });
}

module.exports = {
  ensureDir,
  saveBinaryFile,
  saveTextFile,
  listFiles,
  deleteFile,
};
