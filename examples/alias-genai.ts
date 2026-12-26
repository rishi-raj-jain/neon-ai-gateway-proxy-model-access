import { GoogleGenAI } from '@google/genai';

const ai = new GoogleGenAI({
  apiKey: process.env.PROXY_KEY,
  httpOptions: { baseUrl: `${process.env.PROXY_URL}/gemini`, apiVersion: 'v1beta' },
});

const stream = await ai.models.generateContentStream({
  model: 'fast',
  contents: 'Name one Postgres extension in five words or fewer.',
});
let version = '';
for await (const chunk of stream) {
  version ||= chunk.modelVersion ?? '';
  process.stdout.write(chunk.text ?? '');
}
console.log(`\n${version}`);
