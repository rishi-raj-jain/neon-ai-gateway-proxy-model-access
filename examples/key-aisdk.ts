import { createNeon } from '@neon/ai-sdk-provider';
import { generateText } from 'ai';

const neon = createNeon({ baseURL: process.env.PROXY_URL, apiKey: process.env.PROXY_KEY });

for (const model of ['claude-haiku-5-5', 'gpt-5-4-mini', 'gemini-3-8-flash']) {
  try {
    await generateText({ model: neon(model), prompt: 'Say hi', maxRetries: 0 });
    console.log(`${model}: ok`);
  } catch (err: any) {
    console.log(`${model}: ${err.statusCode} ${err.message}`);
  }
}
