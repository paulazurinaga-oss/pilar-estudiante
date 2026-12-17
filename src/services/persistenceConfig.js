function hasFirebaseCredentials(environment) {
  const serviceAccountJson = String(environment.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim();
  const individualCredentials = [
    environment.FIREBASE_PROJECT_ID,
    environment.FIREBASE_CLIENT_EMAIL,
    environment.FIREBASE_PRIVATE_KEY,
  ].every((value) => String(value || '').trim());
  return Boolean(serviceAccountJson || individualCredentials);
}

function useFirebasePersistence(environment = process.env) {
  const configuredProvider = String(environment.PILAR_PERSISTENCE || '').trim().toLowerCase();
  if (configuredProvider === 'local') return false;
  if (configuredProvider === 'firebase') return hasFirebaseCredentials(environment);
  if (configuredProvider && configuredProvider !== 'auto') {
    throw new Error('PILAR_PERSISTENCE debe ser local, firebase o auto.');
  }
  return hasFirebaseCredentials(environment);
}

module.exports = { useFirebasePersistence };
