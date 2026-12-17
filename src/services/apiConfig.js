const apiConfig = {
  primaryProvider: 'gemini',
  gemini: {
    apiKey: process.env.GEMINI_API_KEY || '',
    model: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
    transcriptionModel: process.env.GEMINI_TRANSCRIPTION_MODEL || 'gemini-2.5-flash'
  }
};

module.exports = apiConfig;
